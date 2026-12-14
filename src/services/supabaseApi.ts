import { 
  D1ApiResponse, 
  PerfilAcesso, 
  PerfilPermissaoModulo, 
  Veiculo, 
  EventoAlerta, 
  ParametrizacaoSistema, 
  Motorista, 
  DispositivoRastreador,
  HistoricoPosicao,
  Tenant,
  Usuario,
  UnidadeDepartamento,
  TipoContaTenant,
  StatusEntidade,
  PontoOfflineFila,
  TipoFonteRastreamento,
  FonteDadoPosicao,
  StatusOperacionalVeiculo,
  SessaoViatura,
  RelatorioSessao,
  MODULOS_SISTEMA
} from '../types';
import { 
  SEED_TENANT,
  SEED_TENANTS_LIST,
  SEED_DEPARTAMENTOS,
  SEED_PERFIS, 
  SEED_PERMISSOES, 
  SEED_USUARIOS, 
  SEED_MOTORISTAS, 
  SEED_DISPOSITIVOS, 
  SEED_VEICULOS, 
  SEED_ALERTAS, 
  SEED_PARAMETRIZACAO,
  SEED_HISTORICO_VEICULO_1
} from '../data/seedData';
import { Capacitor } from '@capacitor/core';
import { telemetriaService, deduplicarPontosLoteEstrito, inserirLoteHistoricoPosicoesComTolerancia, isErroUniqueViolation23505, calcularHaversineMetros, garantirSessaoViaturaNoSupabase, montarDadosFechamentoSessao, STATUS_SESSAO_ATIVOS_COMPAT, PontoTelemetriaItem } from './telemetriaService';
import { normalizarPontosEOrdenarOdometro } from '../utils/telemetryCalculations';
import { dbRouter } from './fleetDatabaseRouter';
import { supabase, isSupabaseConfigured, buscarTodosPontosPaginadosSupabase } from './supabaseClient';
import { sqliteStorage } from './sqliteStorageService';

// Controle de monotonicidade de odômetro e deduplicação por (veiculo_id + segundo UTC) nos envios diretos ao Supabase
const ultimoEnvioHistoricoPorVeiculoMap = new Map<string, {
  segundoUtc: number;
  timeMs: number;
  lat: number;
  lng: number;
  odometroKm: number;
  sessaoId: string | null;
}>();

function normalizarMacObdApi(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const hex = raw.trim().replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(hex)) return '';
  return hex.match(/.{2}/g)?.join(':') || '';
}

function normalizarIdentificadorHardwareApi(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const limpo = raw.trim().toUpperCase();
  if (!limpo) return null;
  const macNorm = normalizarMacObdApi(limpo);
  return macNorm || limpo;
}

function pontuarDispositivoParaDedup(d: DispositivoRastreador, criadoEmMs?: number): number {
  let score = 0;
  const hw = normalizarIdentificadorHardwareApi(d.identificador_hardware || d.mac_bluetooth || d.imei);
  if (d.mac_bluetooth || normalizarMacObdApi(hw)) score += 1000;
  else if (hw && !hw.startsWith('CEL-') && hw !== 'CELULAR') score += 500;
  if (d.veiculo_id) score += 200;
  const st = String(d.status_conexao || '').toLowerCase();
  if (st === 'online' || st === 'conectado') score += 100;
  const commMs = d.ultima_comunicacao ? Date.parse(String(d.ultima_comunicacao)) : NaN;
  if (Number.isFinite(commMs)) score += Math.floor(commMs / 1000000);
  else if (criadoEmMs && Number.isFinite(criadoEmMs)) score += Math.floor(criadoEmMs / 10000000);
  return score;
}

function deduplicarDispositivosRastreador(
  lista: Array<DispositivoRastreador & { _criadoEmMs?: number }>
): DispositivoRastreador[] {
  const ordenados = [...lista].sort(
    (a, b) => pontuarDispositivoParaDedup(b, b._criadoEmMs) - pontuarDispositivoParaDedup(a, a._criadoEmMs)
  );

  const chavesHardware = new Set<string>();
  const chavesVeiculoTipo = new Set<string>();
  const resultado: DispositivoRastreador[] = [];

  for (const item of ordenados) {
    const tid = String(item.tenant_id || '').trim().toLowerCase();
    const hwNorm = normalizarIdentificadorHardwareApi(item.identificador_hardware || item.imei);
    const chaveHw = hwNorm ? `${tid}::HW::${hwNorm}` : '';
    const tipoFonteNorm = String(item.tipo_fonte || 'obd2').toLowerCase();
    const ehObd = tipoFonteNorm === 'obd_bluetooth' || tipoFonteNorm === 'obd2' || tipoFonteNorm === 'obd_4g';
    const chaveVeic =
      item.veiculo_id && ehObd ? `${tid}::VEIC::${String(item.veiculo_id)}::${tipoFonteNorm}` : '';

    // Ignora registro órfão legado "celular" sem vínculo de veículo quando marcado incorretamente como OBD2
    if (String(item.id).toLowerCase() === 'celular' && !item.veiculo_id && !item.identificador_hardware) {
      continue;
    }

    if (chaveHw && chavesHardware.has(chaveHw)) continue;
    if (chaveVeic && chavesVeiculoTipo.has(chaveVeic)) continue;

    if (chaveHw) chavesHardware.add(chaveHw);
    if (chaveVeic) chavesVeiculoTipo.add(chaveVeic);

    const { _criadoEmMs: _ignored, ...limpo } = item;
    resultado.push(limpo);
  }

  return resultado;
}

// Mapa de controle de contingência para modo Híbrido Automático (veiculo_id -> timestamp do último pacote 4G)
const ultimosPacotes4GMap = new Map<string, number>();

// Se estiver rodando nativo no Android (Capacitor), aponta sempre para a URL absoluta da Vercel de produção
const isNativeApk = typeof Capacitor !== 'undefined' && (
  Capacitor.isNativePlatform() ||
  (typeof window !== 'undefined' && window.location && window.location.protocol === 'capacitor:')
);

export const API_BASE_URL = isNativeApk
  ? 'https://frotas360.vercel.app'
  : '';

export async function fetchApi(endpoint: string, options?: RequestInit) {
  const url = endpoint.startsWith('http') 
    ? endpoint 
    : `${API_BASE_URL}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
  
  return fetch(url, options);
}

// Configurações e cliente Supabase Nativo
class LocalCacheDatabase {
  private tenant: Tenant;
  private tenantsList: Tenant[];
  private departamentos: UnidadeDepartamento[];
  private perfis: PerfilAcesso[];
  private permissoes: PerfilPermissaoModulo[];
  private usuarios: Usuario[];
  private motoristas: Motorista[];
  private dispositivos: DispositivoRastreador[];
  private veiculos: Veiculo[];
  private alertas: EventoAlerta[];
  private parametrizacao: ParametrizacaoSistema;
  public historico: HistoricoPosicao[];
  private sessoesViatura: SessaoViatura[];

  constructor() {
    // Purga e saneamento de mocks legados do LocalStorage
    try {
      if (typeof localStorage !== 'undefined') {
        const storedActiveId = localStorage.getItem('frotas360_tenant_ativo_id');
        if (storedActiveId === 'tenant-demo-01' || storedActiveId === 'tenant-master') {
          localStorage.removeItem('frotas360_tenant_ativo_id');
        }
      }
    } catch (e) {}

    let loadedTenant = this.load<Tenant>('frotas360_tenant_v2', SEED_TENANT);
    if (!loadedTenant || !loadedTenant.id || String(loadedTenant.id) === 'tenant-demo-01' || (loadedTenant.nome && loadedTenant.nome.includes('Gestão Integrada')) || loadedTenant.cnpj === '46.395.000/0001-39') {
      loadedTenant = SEED_TENANT;
      this.save('frotas360_tenant_v2', loadedTenant);
    }
    this.tenant = loadedTenant;

    let loadedTenantsList = this.load<Tenant[]>('frotas360_tenants_list_v2', SEED_TENANTS_LIST);
    loadedTenantsList = (loadedTenantsList || []).filter(t => 
      t && 
      String(t.id) !== 'tenant-demo-01' && 
      !(t.nome || '').includes('Gestão Integrada') && 
      t.cnpj !== '46.395.000/0001-39'
    );
    if (loadedTenantsList.length === 0) {
      loadedTenantsList = [...SEED_TENANTS_LIST];
    }
    this.tenantsList = loadedTenantsList;
    this.save('frotas360_tenants_list_v2', this.tenantsList);

    const loadedPerfis = this.load('frotas360_perfis_v2', SEED_PERFIS);
    SEED_PERFIS.forEach(sp => {
      const idx = loadedPerfis.findIndex(p => String(p.id) === String(sp.id) || p.nome_perfil.toLowerCase() === sp.nome_perfil.toLowerCase());
      if (idx === -1) {
        loadedPerfis.push(sp);
      } else {
        loadedPerfis[idx] = { ...loadedPerfis[idx], ...sp };
      }
    });
    this.perfis = loadedPerfis;

    const loadedPerms = this.load<PerfilPermissaoModulo[]>('frotas360_permissoes_v2', []);
    if (!loadedPerms || loadedPerms.length === 0) {
      this.permissoes = [...SEED_PERMISSOES];
    } else {
      // Adiciona apenas módulos ausentes sem sobrescrever permissões customizadas ou alteradas
      SEED_PERMISSOES.forEach(sp => {
        const idx = loadedPerms.findIndex(p => String(p.perfil_id) === String(sp.perfil_id) && p.modulo_chave === sp.modulo_chave);
        if (idx === -1) {
          loadedPerms.push(sp);
        }
      });
      this.permissoes = loadedPerms;
    }

    const loadedUsers = this.load('frotas360_usuarios_v2', SEED_USUARIOS);
    SEED_USUARIOS.forEach(su => {
      const idx = loadedUsers.findIndex(u => u.email.toLowerCase() === su.email.toLowerCase());
      if (idx === -1) {
        loadedUsers.push(su);
      } else {
        loadedUsers[idx] = { ...loadedUsers[idx], ...su };
      }
    });
    this.usuarios = loadedUsers;

    // ELIMINAÇÃO TOTAL DE MOCKS: Inicia vazio [] e purga quaisquer resquícios fictícios do cache local
    const rawDeps = this.load<UnidadeDepartamento[]>('frotas360_departamentos_v2', []);
    this.departamentos = rawDeps.filter(d => !String(d.id).startsWith('dep-0'));

    const rawMots = this.load<Motorista[]>('frotas360_motoristas_v2', []);
    this.motoristas = rawMots.filter(m => !String(m.id).startsWith('mot-0'));

    const rawDisps = this.load<DispositivoRastreador[]>('frotas360_dispositivos_v2', []);
    this.dispositivos = rawDisps.filter(d => !String(d.id).startsWith('disp-0'));

    const rawVeics = this.load<Veiculo[]>('frotas360_veiculos_v2', []);
    this.veiculos = rawVeics.filter(v => !String(v.id).startsWith('veic-0'));

    const rawAlertas = this.load<EventoAlerta[]>('frotas360_alertas_v2', []);
    this.alertas = rawAlertas.filter(a => !String(a.id).startsWith('alt-0'));

    this.parametrizacao = this.load('frotas360_parametrizacao_v2', SEED_PARAMETRIZACAO);
    this.historico = this.load('frotas360_historico_v2', []);
    this.sessoesViatura = this.load<SessaoViatura[]>('frotas360_sessoes_viatura_v2', []);

    // Atualiza o storage com os mocks expurgados
    this.save('frotas360_departamentos_v2', this.departamentos);
    this.save('frotas360_motoristas_v2', this.motoristas);
    this.save('frotas360_dispositivos_v2', this.dispositivos);
    this.save('frotas360_veiculos_v2', this.veiculos);
    this.save('frotas360_alertas_v2', this.alertas);
    this.save('frotas360_historico_v2', this.historico);
    this.save('frotas360_sessoes_viatura_v2', this.sessoesViatura);
  }

  private load<T>(key: string, defaultValue: T): T {
    try {
      const stored = localStorage.getItem(key);
      if (stored) return JSON.parse(stored);
    } catch (e) {
      console.warn(`[LocalD1Database] Falha ao recuperar chave ${key}:`, e);
    }
    return defaultValue;
  }

  public save(key: string, value: any): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn(`[LocalD1Database] Falha ao salvar chave ${key}:`, e);
    }
  }

  getTenant(): Tenant {
    return this.tenant;
  }

  getTenantsList(): Tenant[] {
    return [...this.tenantsList];
  }

  adicionarTenant(tenant: Tenant): void {
    const idx = this.tenantsList.findIndex(t => String(t.id) === String(tenant.id));
    if (idx >= 0) {
      this.tenantsList[idx] = tenant;
    } else {
      this.tenantsList.unshift(tenant);
    }
    this.save('frotas360_tenants_list_v2', this.tenantsList);
  }

  editarTenant(id: string | number, dados: Partial<Tenant>): Tenant | null {
    const idx = this.tenantsList.findIndex(t => String(t.id) === String(id));
    if (idx === -1) return null;
    this.tenantsList[idx] = {
      ...this.tenantsList[idx],
      ...dados,
      atualizado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    this.save('frotas360_tenants_list_v2', this.tenantsList);
    if (String(this.tenant.id) === String(id)) {
      this.tenant = this.tenantsList[idx];
      this.save('frotas360_tenant_v2', this.tenant);
    }
    return this.tenantsList[idx];
  }

  excluirTenant(id: string | number): boolean {
    this.tenantsList = this.tenantsList.filter(t => String(t.id) !== String(id));
    this.save('frotas360_tenants_list_v2', this.tenantsList);
    if (String(this.tenant.id) === String(id) && this.tenantsList.length > 0) {
      this.tenant = this.tenantsList[0];
      this.save('frotas360_tenant_v2', this.tenant);
    }
    return true;
  }

  setTenantsList(list: Tenant[]): void {
    if (!list || list.length === 0) return;
    this.tenantsList = [...list];
    this.save('frotas360_tenants_list_v2', this.tenantsList);
    // Se o tenant ativo atual não estiver na lista ou for mock, seleciona o primeiro
    const existe = this.tenantsList.some(t => String(t.id) === String(this.tenant?.id));
    if (!existe && this.tenantsList.length > 0) {
      this.tenant = this.tenantsList[0];
      this.save('frotas360_tenant_v2', this.tenant);
    }
  }

  setTenantAtivo(tenantId: string | number, tenantObj?: Tenant): Tenant {
    if (tenantObj) {
      this.tenant = tenantObj;
      this.save('frotas360_tenant_v2', this.tenant);
      const idx = this.tenantsList.findIndex(t => String(t.id) === String(tenantId));
      if (idx >= 0) {
        this.tenantsList[idx] = tenantObj;
      } else {
        this.tenantsList.unshift(tenantObj);
      }
      this.save('frotas360_tenants_list_v2', this.tenantsList);
      return this.tenant;
    }
    const encontrado = this.tenantsList.find(t => String(t.id) === String(tenantId));
    if (encontrado) {
      this.tenant = encontrado;
      this.save('frotas360_tenant_v2', this.tenant);
    }
    return this.tenant;
  }

  getDepartamentos(tenantId?: string | number): UnidadeDepartamento[] {
    const tid = tenantId || this.tenant.id;
    return this.departamentos.filter(d => String(d.tenant_id) === String(tid));
  }

  setDepartamentos(novos: UnidadeDepartamento[], tenantId?: string | number): void {
    const tid = tenantId || this.tenant.id;
    this.departamentos = [
      ...this.departamentos.filter(d => String(d.tenant_id) !== String(tid)),
      ...novos
    ];
    this.save('frotas360_departamentos_v2', this.departamentos);
  }

  editarDepartamento(id: string | number, dados: Partial<UnidadeDepartamento>): void {
    const idx = this.departamentos.findIndex(d => String(d.id) === String(id));
    if (idx >= 0) {
      this.departamentos[idx] = { ...this.departamentos[idx], ...dados };
      this.save('frotas360_departamentos_v2', this.departamentos);
    }
  }

  excluirDepartamento(id: string | number): void {
    this.departamentos = this.departamentos.filter(d => String(d.id) !== String(id));
    this.save('frotas360_departamentos_v2', this.departamentos);
  }

  getPerfis(): PerfilAcesso[] {
    return [...this.perfis];
  }

  criarPerfil(dados: {
    id?: string;
    tenant_id?: string | number;
    nome_perfil: string;
    descricao?: string;
    is_superadmin?: number;
    ativo?: number;
    criado_em?: string;
  } | string, descricao?: string, tenantId?: string | number): PerfilAcesso {
    let id: string;
    let tid: string | number;
    let nome: string;
    let desc: string;
    let criadoEm: string;

    if (typeof dados === 'object') {
      id = dados.id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `perfil-${Date.now()}`);
      tid = dados.tenant_id || this.tenant.id;
      nome = (dados.nome_perfil || '').trim();
      desc = (dados.descricao || '').trim();
      criadoEm = dados.criado_em || new Date().toISOString();
    } else {
      id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `perfil-${Date.now()}`;
      tid = tenantId || this.tenant.id;
      nome = (dados || '').trim();
      desc = (descricao || '').trim();
      criadoEm = new Date().toISOString();
    }

    const novo: PerfilAcesso = {
      id,
      tenant_id: tid,
      nome_perfil: nome,
      descricao: desc,
      is_superadmin: 0,
      ativo: 1,
      criado_em: criadoEm
    };

    const idx = this.perfis.findIndex(p => String(p.id) === String(id) || p.nome_perfil.toLowerCase() === nome.toLowerCase());
    if (idx >= 0) {
      this.perfis[idx] = { ...this.perfis[idx], ...novo };
    } else {
      this.perfis.push(novo);
    }
    this.save('frotas360_perfis_v2', this.perfis);
    return novo;
  }

  getPermissoes(): PerfilPermissaoModulo[] {
    return [...this.permissoes];
  }

  getPermissoesPorPerfil(perfilId: string | number, tenantId?: string | number): PerfilPermissaoModulo[] {
    const perfilObj = this.perfis.find(p => String(p.id) === String(perfilId) || p.nome_perfil.toLowerCase() === String(perfilId).toLowerCase());
    const targetId = perfilObj ? String(perfilObj.id) : String(perfilId);
    const tid = tenantId ? String(tenantId) : '';
    const filtradas = this.permissoes.filter(p => {
      const matchPerfil = String(p.perfil_id) === targetId || String(p.perfil_id) === String(perfilId);
      if (!matchPerfil) return false;
      if (tid && p.tenant_id) {
        return String(p.tenant_id) === tid;
      }
      return true;
    });

    if (filtradas.length > 0) return filtradas;
    return this.permissoes.filter(p => String(p.perfil_id) === targetId || String(p.perfil_id) === String(perfilId));
  }

  upsertPermissoesBatch(novasPermissoes: PerfilPermissaoModulo[]): void {
    if (!novasPermissoes.length) return;
    const perfilId = String(novasPermissoes[0].perfil_id);
    const tenantId = novasPermissoes[0].tenant_id ? String(novasPermissoes[0].tenant_id) : '';
    
    // Remove permissões antigas do perfil para o mesmo tenant_id (se houver) ou apenas pelo perfil_id
    this.permissoes = this.permissoes.filter(p => {
      if (String(p.perfil_id) !== perfilId) return true;
      if (tenantId && p.tenant_id && String(p.tenant_id) !== tenantId) return true;
      return false;
    });
    
    // Adiciona as novas
    novasPermissoes.forEach((perm, idx) => {
      this.permissoes.push({
        ...perm,
        id: perm.id || `perm-${perfilId}-${idx}-${Date.now()}`
      });
    });

    this.save('frotas360_permissoes_v2', this.permissoes);
  }

  getVeiculos(
    departamentoId?: string | number | null,
    tenantId?: string | number,
    bloqueioEstritoSecretaria: boolean = false
  ): Veiculo[] {
    // Vincula dados de motorista, dispositivo e departamento aos veículos do mesmo tenant/prefeitura
    const tid = String(tenantId || this.tenant.id || '').trim();
    let lista = this.veiculos.filter(v => {
      const vTid = String(v.tenant_id || (v as any).prefeitura_id || '').trim();
      return vTid === tid;
    });

    // Só restringe por secretaria_id/departamento_id se houver bloqueio explícito;
    // caso contrário preserva todas as viaturas da mesma prefeitura (incluindo departamento_id = null).
    if (departamentoId && bloqueioEstritoSecretaria) {
      lista = lista.filter(v => String(v.departamento_id || '') === String(departamentoId));
    } else if (departamentoId) {
      const depAlvo = String(departamentoId);
      lista = [...lista].sort((a, b) => {
        const aMatch = String(a.departamento_id || '') === depAlvo ? 0 : 1;
        const bMatch = String(b.departamento_id || '') === depAlvo ? 0 : 1;
        return aMatch - bMatch;
      });
    }

    return lista.map(v => {
      const motorista = this.motoristas.find(m => String(m.id) === String(v.motorista_id));
      const dispositivo = this.dispositivos.find(d => String(d.id) === String(v.dispositivo_id));
      const departamento = this.departamentos.find(dep => String(dep.id) === String(v.departamento_id));
      return {
        ...v,
        motorista,
        dispositivo,
        departamento
      };
    });
  }

  salvarVeiculo(veiculo: Veiculo): Veiculo {
    const idx = this.veiculos.findIndex(v => String(v.id) === String(veiculo.id));
    if (idx >= 0) {
      this.veiculos[idx] = { ...this.veiculos[idx], ...veiculo };
    } else {
      const novo = {
        ...veiculo,
        id: veiculo.id || `veic-${Date.now()}`,
        tenant_id: this.tenant.id,
        ultima_atualizacao: new Date().toISOString().replace('T', ' ').substring(0, 19)
      };
      this.veiculos.push(novo);
    }
    this.save('frotas360_veiculos_v2', this.veiculos);
    return veiculo;
  }

  setVeiculos(novos: Veiculo[], tenantId?: string | number): void {
    const tid = tenantId || this.tenant.id;
    this.veiculos = [
      ...this.veiculos.filter(v => String(v.tenant_id) !== String(tid)),
      ...novos
    ];
    this.save('frotas360_veiculos_v2', this.veiculos);
  }

  editarVeiculo(id: string | number, dados: Partial<Veiculo>): void {
    const idx = this.veiculos.findIndex(v => String(v.id) === String(id));
    if (idx >= 0) {
      this.veiculos[idx] = { ...this.veiculos[idx], ...dados };
      this.save('frotas360_veiculos_v2', this.veiculos);
    }
  }

  excluirVeiculo(id: string | number): void {
    this.veiculos = this.veiculos.filter(v => String(v.id) !== String(id));
    this.dispositivos = this.dispositivos.filter(d => String(d.veiculo_id) !== String(id));
    this.save('frotas360_veiculos_v2', this.veiculos);
    this.save('frotas360_dispositivos_v2', this.dispositivos);
  }

  getAlertas(tenantId?: string | number): EventoAlerta[] {
    const tid = tenantId || this.tenant.id;
    return this.alertas.filter(a => String(a.tenant_id) === String(tid));
  }

  setAlertas(novos: EventoAlerta[], tenantId?: string | number): void {
    const tid = tenantId || this.tenant.id;
    this.alertas = [
      ...this.alertas.filter(a => String(a.tenant_id) !== String(tid)),
      ...novos
    ];
    this.save('frotas360_alertas_v2', this.alertas);
  }

  reconhecerAlerta(alertaId: string | number, usuarioNome: string): boolean {
    const alerta = this.alertas.find(a => String(a.id) === String(alertaId));
    if (alerta) {
      alerta.reconhecido = 1;
      alerta.reconhecido_por = usuarioNome;
      alerta.data_reconhecimento = new Date().toISOString().replace('T', ' ').substring(0, 19);
      this.save('frotas360_alertas_v2', this.alertas);
      return true;
    }
    return false;
  }

  getParametrizacao(): ParametrizacaoSistema {
    return { ...this.parametrizacao };
  }

  salvarParametrizacao(dados: Partial<ParametrizacaoSistema>): ParametrizacaoSistema {
    this.parametrizacao = {
      ...this.parametrizacao,
      ...dados,
      atualizado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    this.save('frotas360_parametrizacao_v2', this.parametrizacao);
    return this.parametrizacao;
  }

  getMotoristas(tenantId?: string | number): Motorista[] {
    const tid = tenantId || this.tenant.id;
    return this.motoristas.filter(m => String(m.tenant_id) === String(tid));
  }

  setMotoristas(novos: Motorista[], tenantId?: string | number): void {
    const tid = tenantId || this.tenant.id;
    this.motoristas = [
      ...this.motoristas.filter(m => String(m.tenant_id) !== String(tid)),
      ...novos
    ];
    this.save('frotas360_motoristas_v2', this.motoristas);
  }

  editarMotorista(id: string | number, dados: Partial<Motorista>): void {
    const idx = this.motoristas.findIndex(m => String(m.id) === String(id));
    if (idx >= 0) {
      this.motoristas[idx] = { ...this.motoristas[idx], ...dados };
      this.save('frotas360_motoristas_v2', this.motoristas);
    }
  }

  excluirMotorista(id: string | number): void {
    this.motoristas = this.motoristas.filter(m => String(m.id) !== String(id));
    this.save('frotas360_motoristas_v2', this.motoristas);
  }

  getDispositivos(tenantId?: string | number): DispositivoRastreador[] {
    const tid = tenantId || this.tenant.id;
    return this.dispositivos.filter(d => String(d.tenant_id) === String(tid));
  }

  setDispositivos(novos: DispositivoRastreador[], tenantId?: string | number): void {
    const tid = tenantId || this.tenant.id;
    this.dispositivos = [
      ...this.dispositivos.filter(d => String(d.tenant_id) !== String(tid)),
      ...novos
    ];
    this.save('frotas360_dispositivos_v2', this.dispositivos);
  }

  excluirDispositivo(id: string | number): void {
    this.dispositivos = this.dispositivos.filter(d => String(d.id) !== String(id));
    this.save('frotas360_dispositivos_v2', this.dispositivos);
  }

  adicionarPontoHistorico(p: PontoOfflineFila): void {
    const v = this.veiculos.find(veic => String(veic.id) === String(p.veiculo_id));
    const tipoCombustivel = v?.tipo_combustivel || 'flex';

    const isCelular = p.fonte_dado === 'celular';

    // Calcula métricas de consumo e saúde da ECU com regras estequiométricas do OBD2 (apenas se OBD)
    const metricas = !isCelular ? telemetriaService.calcularMetricas({
      maf_gs: p.maf_gs,
      velocidade_kmh: p.velocidade,
      rpm: p.rpm ?? (p.velocidade > 0 ? 1800 : 700),
      temperatura_motor: p.temperatura_motor ?? 88.0,
      nivel_combustivel_pct: p.nivel_combustivel ?? v?.ultimo_nivel_combustivel ?? 68,
      tensao_bateria_v: p.tensao_bateria ?? 14.1,
      tipo_combustivel: tipoCombustivel,
      ignicao: p.ignicao
    }) : null;

    // Formato serializado solicitado
    const dadosExtras = isCelular
      ? {
          fonte: 'celular',
          fonte_dado: 'celular' as FonteDadoPosicao,
          motorista_id: p.motorista_id || null,
          motorista_nome: p.motorista_nome || null,
          device_uuid: p.device_uuid || undefined,
          precisao_gps: p.precisao,
          capturado_em: p.capturado_em
        }
      : {
          km_l: metricas?.km_l,
          consumo_lh: metricas?.consumo_lh,
          nivel_tanque_pct: metricas?.nivel_tanque_pct,
          tensao_v: metricas?.tensao_v,
          fonte: p.fonte_dado,
          fonte_dado: (p.fonte_dado || 'celular') as FonteDadoPosicao,
          motorista_id: p.motorista_id || null,
          motorista_nome: p.motorista_nome || null,
          device_uuid: p.device_uuid || undefined,
          precisao_gps: p.precisao,
          capturado_em: p.capturado_em
        };

    const novoPonto: HistoricoPosicao = {
      id: p.id,
      veiculo_id: p.veiculo_id,
      dispositivo_id: p.veiculo_id,
      latitude: p.latitude,
      longitude: p.longitude,
      velocidade: p.velocidade,
      rumo: p.rumo || 0,
      ignicao: p.ignicao ? 1 : 0,
      temperatura_motor: isCelular ? undefined : metricas?.temperatura_motor,
      rpm: isCelular ? undefined : metricas?.rpm,
      tensao_bateria: isCelular ? undefined : metricas?.tensao_v,
      odometro: 0,
      fonte_dado: p.fonte_dado as FonteDadoPosicao,
      precisao_gps: p.precisao,
      capturado_em: p.capturado_em,
      sincronizado_em: new Date().toISOString(),
      dados_extras_json: dadosExtras as any,
      data_hora: p.capturado_em
    };

    this.historico.push(novoPonto);
    if (this.historico.length > 500) {
      this.historico.shift();
    }
    this.save('frotas360_historico_v2', this.historico);

    // Atualiza veículo APENAS se o ponto for mais recente
    if (v) {
      const pontoTime = new Date(p.capturado_em).getTime();
      const veicTime = v.capturado_em ? new Date(v.capturado_em).getTime() : 0;
      if (pontoTime >= veicTime) {
        v.ultima_latitude = p.latitude;
        v.ultima_longitude = p.longitude;
        v.ultima_velocidade = p.velocidade;
        v.ultimo_rumo = p.rumo || 0;
        v.ultima_ignicao = p.ignicao ? 1 : 0;
        const velMin = v.velocidade_minima_rastreio ?? 2.0;
        v.status_operacional = p.velocidade >= velMin ? 'em_transito' : (p.ignicao ? 'parado_ligado' : 'desligado');
        v.fonte_dado = p.fonte_dado;
        v.precisao_gps = p.precisao;
        v.capturado_em = p.capturado_em;
        if (p.motorista_id) v.motorista_ativo_id = p.motorista_id;
        if (p.motorista_nome) v.motorista_ativo_nome = p.motorista_nome;
        if (p.device_uuid) v.device_uuid_ativo = p.device_uuid;
        v.sincronizado_em = new Date().toISOString();
        v.ultima_atualizacao = new Date(p.capturado_em).toLocaleTimeString('pt-BR');

        // Atualiza campos de telemetria ECU & Consumo na tabela veiculos APENAS se for OBD
        if (!isCelular && metricas) {
          v.ultimo_rpm = metricas.rpm;
          v.ultima_temperatura_motor = metricas.temperatura_motor;
          v.ultimo_nivel_combustivel = metricas.nivel_tanque_pct;
          v.ultima_tensao_bateria = metricas.tensao_v;
          v.ultimo_consumo_kml = metricas.km_l;
          v.ultimo_consumo_lh = metricas.consumo_lh;
        }

        this.save('frotas360_veiculos_v2', this.veiculos);
      }
    }
  }

  assumirViatura(veiculoId: string | number, motoristaId: string | number, motoristaNome: string, deviceUuid: string): Veiculo | null {
    const v = this.veiculos.find(veic => String(veic.id) === String(veiculoId));
    if (v) {
      v.motorista_id = motoristaId;
      v.motorista_ativo_id = motoristaId;
      v.motorista_ativo_nome = motoristaNome;
      v.device_uuid_ativo = deviceUuid;
      v.turno_iniciado_em = new Date().toISOString();
      v.status_operacional = 'em_transito';
      v.status = 'ativo';
      v.ultima_ignicao = 1;
      this.save('frotas360_veiculos_v2', this.veiculos);
      return v;
    }
    return null;
  }

  finalizarTurno(veiculoId: string | number): Veiculo | null {
    const v = this.veiculos.find(veic => String(veic.id) === String(veiculoId));
    if (v) {
      v.motorista_id = null;
      v.motorista_ativo_id = null;
      v.motorista_ativo_nome = null;
      v.device_uuid_ativo = null;
      v.turno_iniciado_em = null;
      v.status_operacional = 'disponivel';
      v.status = 'ativo';
      v.ultima_ignicao = 0;
      v.ultima_velocidade = 0;
      this.save('frotas360_veiculos_v2', this.veiculos);
      return v;
    }
    return null;
  }

  criarTenant(dados: { 
    nome: string; 
    cnpj: string; 
    tipo_conta: TipoContaTenant; 
    limite_veiculos: number; 
    tempo_min_parada_min?: number;
    raio_parada_metros?: number;
    velocidade_parado_kmh?: number;
    usuario_gestor?: { nome: string; email: string; cargo?: string } 
  }): Tenant {
    const novo: Tenant = {
      id: `tenant-${Date.now()}`,
      nome: dados.nome,
      cnpj: dados.cnpj,
      slug: ((dados.nome || 'tenant') + '').toLowerCase().replace(/[^a-z0-9]/g, '-'),
      tipo_conta: dados.tipo_conta,
      limite_veiculos: dados.limite_veiculos || 20,
      tempo_min_parada_min: dados.tempo_min_parada_min || 3,
      raio_parada_metros: dados.raio_parada_metros || 25,
      velocidade_parado_kmh: dados.velocidade_parado_kmh || 2.0,
      status: 'ativo',
      criado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    this.tenantsList.push(novo);
    this.save('frotas360_tenants_list_v2', this.tenantsList);

    if (dados.usuario_gestor) {
      const novoUsuario: Usuario = {
        id: `usr-${Date.now()}`,
        tenant_id: novo.id,
        perfil_id: 'perfil-master-01',
        departamento_id: null,
        nome: dados.usuario_gestor.nome,
        email: dados.usuario_gestor.email,
        cargo: dados.usuario_gestor.cargo || 'Gestor Responsável',
        status: 'ativo',
        criado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
      };
      this.usuarios.push(novoUsuario);
      this.save('frotas360_usuarios_v2', this.usuarios);
    }

    return novo;
  }

  criarDepartamento(dados: { nome: string; sigla: string; responsavel_nome: string; telefone: string; tenant_id?: string | number }): UnidadeDepartamento {
    const novo: UnidadeDepartamento = {
      id: `dep-${Date.now()}`,
      tenant_id: dados.tenant_id || this.tenant.id,
      nome: dados.nome,
      sigla: dados.sigla.toUpperCase(),
      responsavel_nome: dados.responsavel_nome,
      telefone: dados.telefone,
      criado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    this.departamentos.push(novo);
    this.save('frotas360_departamentos_v2', this.departamentos);
    return novo;
  }

  cadastrarVeiculoComRastreador(
    veiculoData: Partial<Veiculo>,
    dispositivoData?: Partial<DispositivoRastreador>
  ): { veiculo: Veiculo; dispositivo?: DispositivoRastreador } {
    let dispCriado: DispositivoRastreador | undefined;
    const veicId = veiculoData.id || `veic-${Date.now()}`;
    const tipoFonte = dispositivoData?.tipo_fonte || veiculoData.tipo_fonte_rastreamento || 'obd2';

    if (dispositivoData && (dispositivoData.imei || tipoFonte === 'celular' || tipoFonte === 'obd_bluetooth' || dispositivoData.device_uuid)) {
      const sufixoUnico = (typeof crypto !== 'undefined' && crypto.randomUUID) 
        ? crypto.randomUUID().replace(/-/g, '').substring(0, 12).toUpperCase()
        : `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 10000)}`;

      const imeiTratado = (dispositivoData.imei && dispositivoData.imei.trim() !== 'CEL-COMPARTILHADO' && !dispositivoData.imei.startsWith('BT-'))
        ? dispositivoData.imei.trim()
        : (
          tipoFonte === 'obd_bluetooth' ? `OBD-${sufixoUnico}` :
          tipoFonte === 'celular' ? `CEL-${sufixoUnico}` :
          (dispositivoData.imei?.trim() || `IMEI-${sufixoUnico}`)
        );

      dispCriado = {
        id: `disp-${Date.now()}`,
        tenant_id: this.tenant.id,
        veiculo_id: veicId,
        tipo_fonte: tipoFonte,
        device_uuid: dispositivoData.device_uuid || (tipoFonte === 'celular' ? `cel-${sufixoUnico.slice(-6).toLowerCase()}` : undefined),
        imei: imeiTratado,
        modelo_hardware: dispositivoData.modelo_hardware || (tipoFonte === 'celular' ? 'PWA Mobile GPS' : tipoFonte === 'obd_bluetooth' ? 'OBD2 Bluetooth ELM327' : 'Teltonika FMB920 4G'),
        numero_chip_sim: dispositivoData.numero_chip_sim || (tipoFonte === 'celular' ? 'GPS Nativo / Web API' : tipoFonte === 'obd_bluetooth' ? 'Bluetooth BLE' : '+5511999990000'),
        operadora: dispositivoData.operadora || (tipoFonte === 'celular' ? 'Dados Móveis Celular' : tipoFonte === 'obd_bluetooth' ? 'Bluetooth BLE / Smartphone' : 'Vivo M2M 4G LTE'),
        protocolo: dispositivoData.protocolo || ((tipoFonte === 'celular' || tipoFonte === 'obd_bluetooth') ? 'pwa_gps' : 'teltonika'),
        porta_servidor: dispositivoData.porta_servidor || 5027,
        status_conexao: 'online',
        ultima_comunicacao: new Date().toISOString().replace('T', ' ').substring(0, 19)
      };
      this.dispositivos.push(dispCriado);
      this.save('frotas360_dispositivos_v2', this.dispositivos);
    }

    const novoVeic: Veiculo = {
      id: veicId,
      tenant_id: this.tenant.id,
      dispositivo_id: dispCriado?.id || veiculoData.dispositivo_id || null,
      motorista_id: veiculoData.motorista_id || null,
      departamento_id: veiculoData.departamento_id || null,
      numero_patrimonio: veiculoData.numero_patrimonio || null,
      placa: (veiculoData.placa || 'BRA-0000').toUpperCase(),
      marca: veiculoData.marca || 'Genérica',
      modelo: veiculoData.modelo || 'Modelo Padrão',
      ano: veiculoData.ano || 2024,
      cor: veiculoData.cor || 'Branco',
      chassi: veiculoData.chassi || `9BW${Date.now()}`,
      renavam: veiculoData.renavam || '01293847561',
      tipo_combustivel: veiculoData.tipo_combustivel || 'Diesel S10',
      odometro_km: veiculoData.odometro_km || 0,
      horimetro_horas: 0,
      status_operacional: 'desligado',
      ultima_latitude: veiculoData.ultima_latitude || 0,
      ultima_longitude: veiculoData.ultima_longitude || 0,
      ultima_velocidade: veiculoData.ultima_velocidade || 0,
      ultimo_rumo: veiculoData.ultimo_rumo || 0,
      ultima_ignicao: veiculoData.ultima_ignicao ? 1 : 0,
      ultima_temperatura_motor: tipoFonte === 'celular' ? undefined : (veiculoData.ultima_temperatura_motor || 85.0),
      ultimo_rpm: tipoFonte === 'celular' ? undefined : (veiculoData.ultimo_rpm || 700),
      ultima_tensao_bateria: tipoFonte === 'celular' ? undefined : (veiculoData.ultima_tensao_bateria || 14.2),
      tipo_fonte_rastreamento: tipoFonte,
      fonte_dado: veiculoData.fonte_dado || (tipoFonte === 'celular' ? 'celular' : 'obd2'),
      precisao_gps: veiculoData.precisao_gps || (tipoFonte === 'celular' ? 5 : 2),
      capturado_em: veiculoData.capturado_em || new Date().toISOString(),
      sincronizado_em: new Date().toISOString(),
      ultima_atualizacao: new Date().toLocaleTimeString('pt-BR')
    };

    this.veiculos.push(novoVeic);
    this.save('frotas360_veiculos_v2', this.veiculos);

    return { veiculo: novoVeic, dispositivo: dispCriado };
  }

  getUsuarios(tenantId?: string | number): Usuario[] {
    const tid = tenantId || this.tenant.id;
    return this.usuarios.filter(u => String(u.tenant_id) === String(tid));
  }

  salvarUsuario(usuarioData: Partial<Usuario>): Usuario {
    const novo: Usuario = {
      id: usuarioData.id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `usr-${Date.now()}`),
      tenant_id: usuarioData.tenant_id || this.tenant.id,
      perfil_id: usuarioData.perfil_id || usuarioData.perfil || 'perfil-master-01',
      perfil: usuarioData.perfil || 'Operador CCO',
      departamento_id: usuarioData.departamento_id || null,
      nome: usuarioData.nome || 'Novo Utilizador',
      email: usuarioData.email || '',
      cargo: usuarioData.cargo || usuarioData.nome_perfil || 'Operador CCO',
      telefone: usuarioData.telefone || '',
      status: usuarioData.status || (usuarioData.ativo === 0 ? 'inativo' : 'ativo'),
      ativo: usuarioData.ativo !== undefined ? usuarioData.ativo : 1,
      senha_hash: usuarioData.senha_hash || usuarioData.senha || '',
      criado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    const idx = this.usuarios.findIndex(u => String(u.id) === String(novo.id));
    if (idx >= 0) {
      this.usuarios[idx] = { ...this.usuarios[idx], ...novo };
    } else {
      this.usuarios.push(novo);
    }
    this.save('frotas360_usuarios_v2', this.usuarios);
    return novo;
  }

  editarUsuario(id: string | number, dados: Partial<Usuario>): boolean {
    const idx = this.usuarios.findIndex(u => String(u.id) === String(id));
    if (idx >= 0) {
      this.usuarios[idx] = { ...this.usuarios[idx], ...dados };
      this.save('frotas360_usuarios_v2', this.usuarios);
      return true;
    }
    return false;
  }

  excluirUsuario(id: string | number): boolean {
    this.usuarios = this.usuarios.filter(u => String(u.id) !== String(id));
    this.save('frotas360_usuarios_v2', this.usuarios);
    return true;
  }

  salvarMotorista(motoristaData: Partial<Motorista>): Motorista {
    const id = motoristaData.id || `mot-${Date.now()}`;
    const novo: Motorista = {
      id,
      tenant_id: motoristaData.tenant_id || this.tenant.id,
      departamento_id: motoristaData.departamento_id || null,
      nome: motoristaData.nome || 'Novo Motorista',
      cpf: motoristaData.cpf || '',
      cnh_numero: motoristaData.cnh_numero || '',
      cnh_categoria: motoristaData.cnh_categoria || 'B',
      cnh_validade: motoristaData.cnh_validade || '2029-01-01',
      rfid_tag: motoristaData.rfid_tag || `RFID-${Date.now().toString().slice(-4)}`,
      telefone: motoristaData.telefone || '',
      token_acesso: motoristaData.token_acesso || `tok-${id}`,
      status: 'ativo',
      foto_url: motoristaData.foto_url || undefined,
      criado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    const idx = this.motoristas.findIndex(m => String(m.id) === String(novo.id));
    if (idx >= 0) {
      this.motoristas[idx] = { ...this.motoristas[idx], ...novo };
    } else {
      this.motoristas.push(novo);
    }
    this.save('frotas360_motoristas_v2', this.motoristas);
    return novo;
  }

  buscarMotoristaPorToken(token: string): Motorista | null {
    const t = (token || '').trim();
    if (!t) return null;
    return this.motoristas.find(m => (m.token_acesso === t || String(m.id) === t) && (m.ativo === 1 || m.status === 'ativo' || m.ativo === undefined)) || null;
  }

  iniciarSessaoViatura(sessao: SessaoViatura): SessaoViatura {
    // Encerra qualquer sessão ativa anterior do motorista ou veículo
    const agora = new Date().toISOString();
    this.sessoesViatura = this.sessoesViatura.map(s => {
      if ((String(s.motorista_id) === String(sessao.motorista_id) || String(s.veiculo_id) === String(sessao.veiculo_id)) && s.status === 'ativo') {
        return { 
          ...s, 
          status: 'finalizado' as const, 
          finalizado_em: agora
        };
      }
      return s;
    });
    this.sessoesViatura.unshift(sessao);
    this.save('frotas360_sessoes_viatura_v2', this.sessoesViatura);
    return sessao;
  }

  encerrarSessaoViatura(sessaoId: string | number, dadosFinais: Partial<SessaoViatura>): SessaoViatura | null {
    const idx = this.sessoesViatura.findIndex(s => String(s.id) === String(sessaoId));
    if (idx !== -1) {
      const agora = dadosFinais.finalizado_em || new Date().toISOString();
      this.sessoesViatura[idx] = {
        ...this.sessoesViatura[idx],
        ...dadosFinais,
        status: 'finalizado',
        finalizado_em: agora
      };
      this.save('frotas360_sessoes_viatura_v2', this.sessoesViatura);
      return this.sessoesViatura[idx];
    }
    return null;
  }

  getSessaoAtivaMotorista(motoristaId: string | number): SessaoViatura | null {
    return this.sessoesViatura.find(s => String(s.motorista_id) === String(motoristaId) && s.status === 'ativo') || null;
  }

  getSessaoAtivaVeiculo(veiculoId: string | number): SessaoViatura | null {
    return this.sessoesViatura.find(s => String(s.veiculo_id) === String(veiculoId) && s.status === 'ativo') || null;
  }

  getSessoesViatura(veiculoId?: string | number, motoristaId?: string | number): SessaoViatura[] {
    let res = this.sessoesViatura;
    if (veiculoId) res = res.filter(s => String(s.veiculo_id) === String(veiculoId));
    if (motoristaId) res = res.filter(s => String(s.motorista_id) === String(motoristaId));
    return res;
  }

  limparSessoesViatura(veiculoId?: string | number): void {
    if (veiculoId) {
      this.sessoesViatura = this.sessoesViatura.filter(s => String(s.veiculo_id) !== String(veiculoId));
    } else {
      this.sessoesViatura = [];
    }
    this.save('frotas360_sessoes_viatura_v2', this.sessoesViatura);
  }

  atualizarLocalizacaoVeiculo(veiculoId: string | number, latitude: number, longitude: number, velocidade = 0, rumo = 0): void {
    const v = this.veiculos.find(ve => String(ve.id) === String(veiculoId));
    if (v) {
      v.ultima_latitude = latitude;
      v.ultima_longitude = longitude;
      v.ultima_velocidade = velocidade;
      v.ultimo_rumo = rumo;
      v.ultima_ignicao = 1;
      const velMin = v.velocidade_minima_rastreio ?? 2.0;
      v.status_operacional = velocidade >= velMin ? 'em_transito' : 'parado_ligado';
      v.sincronizado_em = new Date().toISOString();
      v.ultima_atualizacao = new Date().toISOString();
      this.save('frotas360_veiculos_v2', this.veiculos);
    }
  }

  getHistorico(veiculoId?: string | number, tenantId?: string | number): HistoricoPosicao[] {
    const tid = tenantId || this.tenant.id;
    if (veiculoId) {
      return this.historico.filter(h => String(h.veiculo_id) === String(veiculoId));
    }
    const veicIds = this.veiculos.filter(v => String(v.tenant_id) === String(tid)).map(v => String(v.id));
    return this.historico.filter(h => veicIds.includes(String(h.veiculo_id)));
  }

  buscarUsuarioPorEmail(email: string): Usuario | null {
    const limpo = email.trim().toLowerCase();
    const user = this.usuarios.find(
      u => u.email.trim().toLowerCase() === limpo && (u.status === 'ativo' || u.ativo === 1 || u.ativo === true)
    );
    if (!user) return null;
    const tenant = this.tenantsList.find(t => String(t.id) === String(user.tenant_id)) || this.tenant;
    const perfil = this.perfis.find(p => String(p.id) === String(user.perfil_id));
    const isSuper = Boolean(
      perfil?.is_superadmin ||
      user.is_superadmin ||
      user.perfil === 'superadmin' ||
      limpo === 'mazenkaleq@gmail.com'
    );

    return {
      ...user,
      razao_social: tenant.razao_social || tenant.nome,
      nome_fantasia: tenant.nome_fantasia || tenant.nome,
      tipo_conta: tenant.tipo_conta,
      is_superadmin: isSuper ? 1 : 0,
      perfil: isSuper ? 'superadmin' : (user.perfil || 'gestor'),
      ativo: 1
    };
  }
}

// Instância singleton do banco local resiliente
const localDb = new LocalCacheDatabase();

/**
 * Cliente de Acesso a Dados (Supabase Nativo e Cache Local Resiliente)
 */
export class SupabaseApiClient {
  private static instance: SupabaseApiClient;
  private isConfigured: boolean;

  private constructor() {
    this.isConfigured = Boolean(isSupabaseConfigured && supabase);
  }

  public static getInstance(): SupabaseApiClient {
    if (!SupabaseApiClient.instance) {
      SupabaseApiClient.instance = new SupabaseApiClient();
    }
    return SupabaseApiClient.instance;
  }

  public isUsingCloudflare(): boolean {
    return false;
  }

  /**
   * Executa consulta direta ou emulação em cache local
   */
  public async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    return this.emularQueryLocal<T>(sql, params);
  }

  /**
   * Executa comandos DDL / DML em lote ou transação
   */
  public async batch(statements: Array<{ sql: string; params?: any[] }>): Promise<boolean> {
    return true;
  }

  /**
   * Emulador inteligente de consultas locais baseado nas tabelas oficiais
   */
  private emularQueryLocal<T>(sql: string, params: any[]): T[] {
    const sqlUpper = sql.toUpperCase();
    if (sqlUpper.includes('FROM UNIDADES_DEPARTAMENTOS')) {
      return localDb.getDepartamentos() as unknown as T[];
    }
    if (sqlUpper.includes('FROM TENANTS')) {
      return localDb.getTenantsList() as unknown as T[];
    }
    if (sqlUpper.includes('FROM VEICULOS')) {
      return localDb.getVeiculos() as unknown as T[];
    }
    if (sqlUpper.includes('FROM EVENTOS_ALERTAS')) {
      return localDb.getAlertas() as unknown as T[];
    }
    if (sqlUpper.includes('FROM PERFIS_ACESSO')) {
      return localDb.getPerfis() as unknown as T[];
    }
    if (sqlUpper.includes('FROM PERFIL_PERMISSOES_MODULOS')) {
      if (params.length > 0) {
        return localDb.getPermissoesPorPerfil(params[0]) as unknown as T[];
      }
      return localDb.getPermissoes() as unknown as T[];
    }
    if (sqlUpper.includes('FROM PARAMETRIZACAO_SISTEMA')) {
      return [localDb.getParametrizacao()] as unknown as T[];
    }
    if (sqlUpper.includes('FROM MOTORISTAS')) {
      return localDb.getMotoristas() as unknown as T[];
    }
    if (sqlUpper.includes('FROM DISPOSITIVOS_RASTREADOR')) {
      return localDb.getDispositivos() as unknown as T[];
    }
    if (sqlUpper.includes('FROM HISTORICO_POSICOES')) {
      return localDb.getHistorico() as unknown as T[];
    }
    if (sqlUpper.includes('FROM USUARIOS')) {
      if (params && params.length > 0) {
        const email = String(params[0]);
        const user = localDb.buscarUsuarioPorEmail(email);
        return user ? ([user] as unknown as T[]) : ([] as T[]);
      }
      return localDb.getUsuarios() as unknown as T[];
    }
    return [] as T[];
  }

  // ==========================================================================
  // MÉTODOS DE ALTO NÍVEL PARA A APLICAÇÃO
  // ==========================================================================

  public async getTenantAtivo(): Promise<Tenant> {
    const tid = this.getTenantAtivoId();
    if (this.isConfigured) {
      try {
        const sql = `SELECT * FROM tenants WHERE id = ? LIMIT 1;`;
        const res = await this.executeD1Http<any>(sql, [tid]);
        if (res.success && res.results && res.results.length > 0) {
          const row = res.results[0];
          return {
            id: row.id,
            nome: row.nome_fantasia || row.razao_social || row.nome || 'Tenant Sem Nome',
            razao_social: row.razao_social || row.nome || '',
            nome_fantasia: row.nome_fantasia || row.nome || '',
            cnpj: row.cnpj_cpf || row.cnpj || '',
            cnpj_cpf: row.cnpj_cpf || row.cnpj || '',
            email_contato: row.email_contato || '',
            telefone: row.telefone || '',
            plano: row.plano || '',
            slug: (row.nome_fantasia || row.nome || '').toLowerCase().replace(/[^a-z0-9]/g, '-'),
            tipo_conta: (row.tipo_conta as TipoContaTenant) || 'empresa',
            limite_veiculos: Number(row.limite_veiculos) || 20,
            tempo_min_parada_min: Number(row.tempo_min_parada_min) || 3,
            raio_parada_metros: Number(row.raio_parada_metros) || 25,
            velocidade_parado_kmh: Number(row.velocidade_parado_kmh) || 2.0,
            status: (row.status as any) || 'ativo',
            criado_em: row.criado_em || new Date().toISOString()
          };
        }
      } catch (e) {
        // Fallback local
      }
    }
    return localDb.getTenant();
  }

  /**
   * Método de compatibilidade para consultas locais (sem chamadas HTTP externas)
   */
  public async executeD1Http<T = any>(sql: string, params: any[] = []): Promise<{ success: boolean; results: T[]; error?: string; status?: number }> {
    try {
      const results = this.emularQueryLocal<T>(sql, params);
      return { success: true, results, status: 200 };
    } catch (err: any) {
      return { success: false, results: [], status: 500, error: err?.message || 'Erro de execução local' };
    }
  }

  public async fetchTenants(): Promise<Tenant[]> {
    console.log('[Supabase Native] Buscando lista de tenants diretamente no Supabase...');
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from('tenants')
          .select('*');

        if (!error && data && data.length > 0) {
          const dadosOrdenados = [...data].sort((a: any, b: any) => {
            const dataA = a.criado_em || a.created_at || '';
            const dataB = b.criado_em || b.created_at || '';
            return dataA.localeCompare(dataB);
          });

          const tenants: Tenant[] = dadosOrdenados.map((row: any) => {
            const nomeFinal = row.nome_fantasia || row.nome_oficial || row.razao_social || row.nome || 'Tenant Sem Nome';
            const razaoFinal = row.nome_oficial || row.razao_social || row.nome_fantasia || row.nome || '';
            const cnpjFinal = row.cnpj_cpf || row.cnpj || '';
            const statusFinal = row.status_conta || row.status || (row.ativo === false ? 'inativo' : 'ativo');
            const telFinal = row.telefone_contato || row.telefone || '';
            const tipoContaFinal = (row.tipo_conta as TipoContaTenant) || 'governo';

            return {
              id: row.id,
              nome: nomeFinal,
              razao_social: razaoFinal,
              nome_fantasia: nomeFinal,
              cnpj: cnpjFinal,
              cnpj_cpf: cnpjFinal,
              email_contato: row.email_contato || '',
              telefone: telFinal,
              plano: tipoContaFinal === 'governo' ? 'Governo CCO' : tipoContaFinal === 'empresa' ? 'Corporativo' : 'Individual',
              slug: String(nomeFinal).toLowerCase().replace(/[^a-z0-9]/g, '-'),
              tipo_conta: tipoContaFinal,
              limite_veiculos: Number(row.limite_veiculos) || 20,
              tempo_min_parada_min: Number(row.tempo_min_parada ?? row.tempo_min_parada_min) || 3,
              raio_parada_metros: Number(row.raio_parada ?? row.raio_parada_metros) || 25,
              velocidade_parado_kmh: Number(row.vel_corte ?? row.velocidade_parado_kmh) || 2.0,
              status: (statusFinal as any) || 'ativo',
              criado_em: row.criado_em || row.created_at || new Date().toISOString()
            };
          });

          localDb.setTenantsList(tenants);
          return tenants;
        }
      } catch (errSupabase) {
        console.warn('[Supabase Native] Falha ao consultar tenants no Supabase, tentando fallback:', errSupabase);
      }
    }

    // Fallback Supabase / local
    if (this.isConfigured) {
      try {
        const sql = `SELECT * FROM tenants WHERE status = 'ativo' ORDER BY criado_em ASC;`;
        const res = await this.executeD1Http<any>(sql, []);
        if (res.success && res.results && res.results.length > 0) {
          const tenants: Tenant[] = res.results.map(row => ({
            id: row.id,
            nome: row.nome_fantasia || row.razao_social || row.nome || 'Tenant Sem Nome',
            razao_social: row.razao_social || row.nome || '',
            nome_fantasia: row.nome_fantasia || row.nome || '',
            cnpj: row.cnpj_cpf || row.cnpj || '',
            cnpj_cpf: row.cnpj_cpf || row.cnpj || '',
            email_contato: row.email_contato || '',
            telefone: row.telefone || '',
            plano: row.plano || '',
            slug: (row.nome_fantasia || row.nome || '').toLowerCase().replace(/[^a-z0-9]/g, '-'),
            tipo_conta: (row.tipo_conta as TipoContaTenant) || 'empresa',
            limite_veiculos: Number(row.limite_veiculos) || 20,
            tempo_min_parada_min: Number(row.tempo_min_parada_min) || 3,
            raio_parada_metros: Number(row.raio_parada_metros) || 25,
            velocidade_parado_kmh: Number(row.velocidade_parado_kmh) || 2.0,
            status: (row.status as any) || 'ativo',
            criado_em: row.criado_em || new Date().toISOString()
          }));
          localDb.setTenantsList(tenants);
          return tenants;
        }
      } catch (e) {}
    }

    return localDb.getTenantsList();
  }

  public async getTenants(): Promise<Tenant[]> {
    try {
      return await this.fetchTenants();
    } catch (e) {
      console.warn('[SupabaseApi] Fallback para lista em cache após falha no Supabase/Cache:', e);
      return localDb.getTenantsList();
    }
  }

  public trocarTenant(tenantId: string | number, tenantObj?: Tenant): Tenant {
    localStorage.setItem('frotas360_tenant_ativo_id', String(tenantId));
    return localDb.setTenantAtivo(tenantId, tenantObj);
  }

  public getTenantAtivoId(): string | number {
    const activeStored = localStorage.getItem('frotas360_tenant_ativo_id');
    if (activeStored) return activeStored;

    const condutorTenant = localStorage.getItem('frotas360_condutor_tenant_id');
    if (condutorTenant) return condutorTenant;

    const tenantGeral = localStorage.getItem('frotas360_tenant_id');
    if (tenantGeral) return tenantGeral;

    const condutorJson = localStorage.getItem('condutor_auth');
    if (condutorJson) {
      try {
        const c = JSON.parse(condutorJson);
        if (c?.tenant_id) return c.tenant_id;
      } catch (e) {}
    }

    const userJson = localStorage.getItem('frotas360_user') || localStorage.getItem('frotas360_usuario');
    if (userJson) {
      try {
        const u = JSON.parse(userJson);
        if (u?.tenant_id) return u.tenant_id;
      } catch (e) {}
    }

    return localDb.getTenant()?.id || 'tenant-pmcv';
  }

  public async getDepartamentos(tenantId?: string | number): Promise<UnidadeDepartamento[]> {
    const tid = tenantId || this.getTenantAtivoId();

    // 1. Consulta prioritária no Supabase (Isolamento Estrito por tenant_id ativo)
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from('unidades_departamentos')
          .select('*')
          .eq('tenant_id', String(tid))
          .order('nome', { ascending: true });

        if (!error && data) {
          const deps: UnidadeDepartamento[] = data.map((r: any) => ({
            id: r.id,
            tenant_id: r.tenant_id,
            nome: r.nome,
            sigla: (r.sigla || '').toUpperCase(),
            responsavel_nome: r.responsavel_nome || r.responsavel || 'Gestor Designado',
            telefone: r.telefone || '',
            criado_em: r.criado_em || new Date().toISOString()
          }));
          localDb.setDepartamentos(deps, tid);
          return deps;
        } else if (error) {
          console.warn('[Supabase] Aviso ao buscar departamentos:', error);
        }
      } catch (sbErr) {
        console.warn('[Supabase] Exceção ao consultar departamentos:', sbErr);
      }
    }

    // 2. Consulta de contingência local em memória/LocalStorage
    return localDb.getDepartamentos(tid);
  }

  public async criarDepartamento(dados: { 
    nome: string; 
    sigla: string; 
    responsavel_nome: string; 
    telefone: string; 
    tenant_id?: string | number 
  }): Promise<UnidadeDepartamento> {
    const tid = dados.tenant_id || this.getTenantAtivoId();
    if (!tid) {
      throw new Error('Falha de isolamento multi-tenant: tenant_id é obrigatório para cadastrar departamento.');
    }
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `dep-${Date.now()}`;
    const novo: UnidadeDepartamento = {
      id,
      tenant_id: tid,
      nome: dados.nome.trim(),
      sigla: dados.sigla.trim().toUpperCase(),
      responsavel_nome: dados.responsavel_nome.trim() || 'Gestor Responsável',
      telefone: dados.telefone.trim() || '(11) 3244-0000',
      criado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };

    // 1. Gravação prioritária no Supabase
    if (isSupabaseConfigured && supabase) {
      // Mapeamento estrito com as colunas reais da tabela unidades_departamentos no Supabase:
      // [id, tenant_id, nome, sigla, responsavel, criado_em]
      const payloadSupabase = {
        id: String(novo.id),
        tenant_id: String(tid),
        nome: novo.nome,
        sigla: novo.sigla,
        responsavel: novo.responsavel_nome,
        criado_em: new Date().toISOString()
      };

      const { error: sbErr } = await supabase
        .from('unidades_departamentos')
        .insert([payloadSupabase]);

      if (sbErr) {
        console.error('[Supabase] Erro ao inserir secretaria/departamento:', sbErr);
        throw new Error(`Falha no Supabase: ${sbErr.message}`);
      }
    }

    localDb.criarDepartamento(novo);
    return novo;
  }

  public async editarDepartamento(
    id: string | number, 
    dados: { nome: string; sigla: string; responsavel_nome: string; telefone: string }
  ): Promise<boolean> {
    // 1. Atualização prioritária no Supabase
    if (isSupabaseConfigured && supabase) {
      // Mapeamento estrito com as colunas reais da tabela unidades_departamentos no Supabase:
      // [nome, sigla, responsavel]
      const payloadUpdate = {
        nome: dados.nome.trim(),
        sigla: dados.sigla.trim().toUpperCase(),
        responsavel: dados.responsavel_nome.trim()
      };

      const { error: sbErr } = await supabase
        .from('unidades_departamentos')
        .update(payloadUpdate)
        .eq('id', String(id));

      if (sbErr) {
        console.error('[Supabase] Erro ao atualizar secretaria/departamento:', sbErr);
        throw new Error(`Falha no Supabase: ${sbErr.message}`);
      }
    }

    localDb.editarDepartamento(id, dados);
    return true;
  }

  public async excluirDepartamento(id: string | number): Promise<boolean> {
    // 1. Exclusão prioritária no Supabase
    if (isSupabaseConfigured && supabase) {
      const { error: sbErr } = await supabase
        .from('unidades_departamentos')
        .delete()
        .eq('id', String(id));

      if (sbErr) {
        console.error('[Supabase] Erro ao excluir secretaria/departamento:', sbErr);
        throw new Error(`Falha no Supabase: ${sbErr.message}`);
      }
    }

    localDb.excluirDepartamento(id);
    return true;
  }

  public async getVeiculos(
    departamentoId?: string | number | null,
    tenantId?: string | number,
    bloqueioEstritoSecretaria: boolean = false
  ): Promise<Veiculo[]> {
    const tid = String(tenantId || this.getTenantAtivoId() || '').trim();

    const aplicarPoliticaSecretaria = (lista: Veiculo[]): Veiculo[] => {
      if (!departamentoId) return lista;
      const depAlvo = String(departamentoId);
      if (bloqueioEstritoSecretaria) {
        return lista.filter(v => String(v.departamento_id || '') === depAlvo);
      }
      // Não bloqueia viaturas da mesma prefeitura por divergência de secretaria_id (ou departamento_id = null);
      // apenas prioriza as da mesma secretaria no topo da listagem.
      return [...lista].sort((a, b) => {
        const aMatch = String(a.departamento_id || '') === depAlvo ? 0 : 1;
        const bMatch = String(b.departamento_id || '') === depAlvo ? 0 : 1;
        return aMatch - bMatch;
      });
    };

    const lerFallbackSqlite = async (): Promise<Veiculo[]> => {
      try {
        if (!sqliteStorage.isAvailable()) {
          await sqliteStorage.init().catch(() => false);
        }
        if (sqliteStorage.isAvailable()) {
          const cacheSqlite = await sqliteStorage.obterVeiculosCache(tid || undefined);
          if (cacheSqlite.length > 0) {
            return aplicarPoliticaSecretaria(cacheSqlite);
          }
        }
      } catch (errSql) {
        console.warn('[SupabaseApiClient] Aviso ao ler fallback SQLite de viaturas:', errSql);
      }
      return [];
    };

    const d1Query = async (): Promise<Veiculo[]> => {
      if (this.isConfigured) {
        try {
          let sql = 'SELECT * FROM veiculos WHERE tenant_id = ?';
          const params: any[] = [tid];
          if (departamentoId && bloqueioEstritoSecretaria) {
            sql += ' AND departamento_id = ?';
            params.push(departamentoId);
          }
          sql += ' ORDER BY criado_em DESC;';

          const res = await this.executeD1Http<any>(sql, params);
          if (res.success) {
            const rawVeics = res.results || [];
            const [deps, mots, disps] = await Promise.all([
              this.getDepartamentos(tid).catch(() => []),
              this.getMotoristas(tid).catch(() => []),
              this.getDispositivos(tid).catch(() => [])
            ]);

            const veics: Veiculo[] = rawVeics.map(r => {
              const dep = deps.find(d => String(d.id) === String(r.departamento_id));
              const mot = mots.find(m => String(m.id) === String(r.motorista_id || r.motorista_padrao_id));
              const disp =
                disps.find(d => r.dispositivo_id && String(d.id) === String(r.dispositivo_id)) ||
                disps.find(d => String(d.veiculo_id) === String(r.id) && Boolean(normalizarMacObdApi(d.mac_bluetooth || d.identificador_hardware || d.imei))) ||
                disps.find(d => String(d.veiculo_id) === String(r.id));
              const tipoFonte = (r.tipo_fonte_rastreamento || 'obd2') as TipoFonteRastreamento;
              const macBluetooth =
                normalizarMacObdApi(
                  r.bluetooth_mac_dispositivo ||
                    r.obd_mac_bluetooth ||
                    r.mac_bluetooth ||
                    disp?.mac_bluetooth ||
                    disp?.identificador_hardware ||
                    disp?.imei
                ) || null;

              return {
                id: r.id,
                tenant_id: r.tenant_id,
                dispositivo_id: r.dispositivo_id || disp?.id || null,
                motorista_id: r.motorista_id || r.motorista_padrao_id || null,
                departamento_id: r.departamento_id || null,
                numero_patrimonio: r.numero_patrimonio || r.patrimonio_numero || null,
                placa: (r.placa || '').toUpperCase(),
                marca: r.marca || '',
                modelo: r.modelo || '',
                ano: Number(r.ano || r.ano_fabricacao) || 2024,
                cor: r.cor || 'Branco',
                chassi: r.chassi || r.chassi_renavam || '',
                renavam: r.renavam || r.chassi_renavam || '',
                tipo_combustivel: r.tipo_combustivel || 'Diesel S10',
                consumo_medio_kml: r.consumo_medio_kml != null ? Number(r.consumo_medio_kml) : 12.0,
                preco_combustivel_atual: r.preco_combustivel_atual != null ? Number(r.preco_combustivel_atual) : 5.89,
                odometro_km: Number(r.odometro_km || r.odometro_atual_km) || 0,
                horimetro_horas: Number(r.horimetro_horas) || 0,
                status_operacional: (r.status_operacional || 'desligado') as any,
                ultima_latitude: Number(r.ultima_latitude) || 0,
                ultima_longitude: Number(r.ultima_longitude) || 0,
                ultima_velocidade: Number(r.ultima_velocidade) || 0,
                ultimo_rumo: Number(r.ultimo_rumo) || 0,
                ultima_ignicao: r.ultima_ignicao ? 1 : 0,
                ultima_temperatura_motor: tipoFonte === 'celular' ? (r.ultima_temperatura_motor != null ? Number(r.ultima_temperatura_motor) : (undefined as any)) : Number(r.ultima_temperatura_motor ?? 84),
                ultimo_rpm: tipoFonte === 'celular' ? (r.ultimo_rpm != null ? Number(r.ultimo_rpm) : (undefined as any)) : Number(r.ultimo_rpm ?? 700),
                ultima_tensao_bateria: tipoFonte === 'celular' ? (r.ultima_tensao_bateria != null ? Number(r.ultima_tensao_bateria) : (undefined as any)) : Number(r.ultima_tensao_bateria ?? 14.2),
                ultimo_nivel_combustivel: tipoFonte === 'celular' ? (r.ultimo_nivel_combustivel != null ? Number(r.ultimo_nivel_combustivel) : (undefined as any)) : (r.ultimo_nivel_combustivel != null ? Number(r.ultimo_nivel_combustivel) : 68),
                ultimo_consumo_kml: tipoFonte === 'celular' ? (undefined as any) : (r.ultimo_consumo_kml != null ? Number(r.ultimo_consumo_kml) : 0),
                ultimo_consumo_lh: tipoFonte === 'celular' ? (undefined as any) : (r.ultimo_consumo_lh != null ? Number(r.ultimo_consumo_lh) : 0),
                tipo_fonte_rastreamento: tipoFonte,
                fonte_dado: (r.fonte_dado || (tipoFonte === 'obd_bluetooth' ? 'obd_bluetooth' : (tipoFonte === 'celular' ? 'celular' : 'obd2'))) as FonteDadoPosicao,
                precisao_gps: Number(r.precisao_gps) || (tipoFonte === 'celular' ? 5 : 2),
                capturado_em: r.capturado_em || r.criado_em || new Date().toISOString(),
                sincronizado_em: r.sincronizado_em || new Date().toISOString(),
                ultima_atualizacao: r.ultima_atualizacao || 'Agora',
                nome_bluetooth: r.nome_bluetooth || disp?.nome_bluetooth || null,
                bluetooth_nome_dispositivo: r.bluetooth_nome_dispositivo || r.nome_bluetooth || disp?.nome_bluetooth || null,
                obd_mac_bluetooth: macBluetooth,
                bluetooth_mac_dispositivo: macBluetooth,
                uso_compartilhado: r.uso_compartilhado !== undefined ? (Number(r.uso_compartilhado) ? 1 : 0) : 1,
                motorista_ativo_id: r.motorista_ativo_id || null,
                motorista_ativo_nome: r.motorista_ativo_nome || null,
                device_uuid_ativo: r.device_uuid_ativo || null,
                turno_iniciado_em: r.turno_iniciado_em || null,
                velocidade_minima_rastreio: r.velocidade_minima_rastreio != null 
                  ? Number(r.velocidade_minima_rastreio) 
                  : (Number(typeof localStorage !== 'undefined' ? localStorage.getItem(`frotas360_vel_min_${r.id}`) : null) || 3.0),
                foto_url: r.foto_url || undefined,
                departamento: dep,
                motorista: mot,
                dispositivo: disp
              };
            });

            localDb.setVeiculos(veics, tid);
            sqliteStorage.salvarVeiculosCache(veics).catch(() => {});
            return aplicarPoliticaSecretaria(veics);
          }
        } catch (e) {
          console.warn('[SupabaseApiClient] Falha ao carregar veículos do Supabase/Cache:', e);
        }
      }
      const cacheSqlite = await lerFallbackSqlite();
      if (cacheSqlite.length > 0) return cacheSqlite;
      return localDb.getVeiculos(departamentoId, tid, bloqueioEstritoSecretaria);
    };

    const supabaseQuery = async (): Promise<Veiculo[]> => {
      if (!isSupabaseConfigured || !supabase) return d1Query();
      let query = supabase.from('veiculos').select('*');
      if (tid) query = query.eq('tenant_id', tid);
      if (departamentoId && bloqueioEstritoSecretaria) {
        query = query.eq('departamento_id', String(departamentoId));
      }
      query = query.order('criado_em', { ascending: false });

      const { data, error } = await query;
      if (error || !data) {
        throw new Error(error?.message || 'Falha ao consultar veiculos no Supabase');
      }

      const [deps, mots, disps] = await Promise.all([
        this.getDepartamentos(tid).catch(() => []),
        this.getMotoristas(tid).catch(() => []),
        this.getDispositivos(tid).catch(() => [])
      ]);

      const veics: Veiculo[] = data.map((r: any) => {
        const dep = deps.find(d => String(d.id) === String(r.departamento_id));
        const mot = mots.find(m => String(m.id) === String(r.motorista_id || r.motorista_padrao_id));
        const disp =
          disps.find(d => r.dispositivo_id && String(d.id) === String(r.dispositivo_id)) ||
          disps.find(d => String(d.veiculo_id) === String(r.id) && Boolean(normalizarMacObdApi(d.mac_bluetooth || d.identificador_hardware || d.imei))) ||
          disps.find(d => String(d.veiculo_id) === String(r.id));
        const tipoFonte = (r.modalidade_rastreamento || r.tipo_fonte_rastreamento || 'obd2') as TipoFonteRastreamento;
        const macBluetooth =
          normalizarMacObdApi(
            r.bluetooth_mac_dispositivo ||
              r.obd_mac_bluetooth ||
              r.mac_bluetooth ||
              disp?.mac_bluetooth ||
              disp?.identificador_hardware ||
              disp?.imei
          ) || null;

        return {
          id: r.id,
          tenant_id: r.tenant_id,
          dispositivo_id: r.dispositivo_id || disp?.id || null,
          motorista_id: r.motorista_id || r.motorista_padrao_id || null,
          departamento_id: r.departamento_id || null,
          numero_patrimonio: r.numero_patrimonio || r.patrimonio_numero || null,
          placa: (r.placa || '').toUpperCase(),
          marca: r.marca || '',
          modelo: r.modelo || '',
          ano: Number(r.ano || r.ano_fabricacao) || 2024,
          cor: r.cor || 'Branco',
          chassi: r.chassi || '',
          renavam: r.renavam || '',
          tipo_combustivel: r.tipo_combustivel || 'Diesel S10',
          consumo_medio_kml: r.consumo_medio_kml != null ? Number(r.consumo_medio_kml) : 12.0,
          preco_combustivel_atual: r.preco_combustivel_atual != null ? Number(r.preco_combustivel_atual) : 5.89,
          odometro_km: Number(r.odometro_km || r.odometro_atual_km || r.hodometro_atual) || 0,
          horimetro_horas: Number(r.horimetro_horas || r.horimetro_atual) || 0,
          status_operacional: (r.status_operacional || 'desligado') as any,
          ultima_latitude: Number(r.ultima_latitude) || 0,
          ultima_longitude: Number(r.ultima_longitude) || 0,
          ultima_velocidade: Number(r.ultima_velocidade) || 0,
          ultimo_rumo: Number(r.ultimo_rumo) || 0,
          ultima_ignicao: r.ultima_ignicao ? 1 : 0,
          ultima_temperatura_motor: r.ultima_temperatura_motor != null ? Number(r.ultima_temperatura_motor) : (tipoFonte === 'celular' ? (undefined as any) : 84),
          ultimo_rpm: r.ultimo_rpm != null ? Number(r.ultimo_rpm) : (tipoFonte === 'celular' ? (undefined as any) : 700),
          ultima_tensao_bateria: r.ultima_tensao_bateria != null ? Number(r.ultima_tensao_bateria) : (tipoFonte === 'celular' ? (undefined as any) : 14.2),
          ultimo_nivel_combustivel: r.ultimo_nivel_combustivel != null ? Number(r.ultimo_nivel_combustivel) : 68,
          ultimo_consumo_kml: r.ultimo_consumo_kml != null ? Number(r.ultimo_consumo_kml) : 0,
          ultimo_consumo_lh: r.ultimo_consumo_lh != null ? Number(r.ultimo_consumo_lh) : 0,
          tipo_fonte_rastreamento: tipoFonte,
          fonte_dado: (tipoFonte === 'obd_bluetooth' ? 'obd_bluetooth' : (tipoFonte === 'celular' ? 'celular' : 'obd2')) as FonteDadoPosicao,
          precisao_gps: tipoFonte === 'celular' ? 5 : 2,
          capturado_em: r.atualizado_em || r.criado_em || new Date().toISOString(),
          sincronizado_em: r.atualizado_em || new Date().toISOString(),
          ultima_atualizacao: r.ultima_atualizacao || 'Agora',
          nome_bluetooth: r.bluetooth_nome_dispositivo || disp?.nome_bluetooth || null,
          bluetooth_nome_dispositivo: r.bluetooth_nome_dispositivo || disp?.nome_bluetooth || null,
          obd_mac_bluetooth: macBluetooth,
          bluetooth_mac_dispositivo: macBluetooth,
          uso_compartilhado: r.viatura_compartilhada !== undefined ? (Number(r.viatura_compartilhada) ? 1 : 0) : 1,
          motorista_ativo_id: r.motorista_ativo_id || null,
          motorista_ativo_nome: r.motorista_ativo_nome || null,
          device_uuid_ativo: r.device_uuid_ativo || null,
          turno_iniciado_em: r.turno_iniciado_em || null,
          velocidade_minima_rastreio: r.velocidade_minima_corte != null ? Number(r.velocidade_minima_corte) : 3.0,
          foto_url: r.foto_url || undefined,
          departamento: dep,
          motorista: mot,
          dispositivo: disp
        };
      });

      localDb.setVeiculos(veics, tid);
      sqliteStorage.salvarVeiculosCache(veics).catch(() => {});
      return aplicarPoliticaSecretaria(veics);
    };

    try {
      const resultadoOnline = await dbRouter.executeRead(d1Query, supabaseQuery);
      if (resultadoOnline && resultadoOnline.length > 0) {
        return resultadoOnline;
      }
      // Se o retorno online veio vazio (ex.: instabilidade/rede), tenta fallback imediato no SQLite do mesmo tenant
      const cacheSqlite = await lerFallbackSqlite();
      if (cacheSqlite.length > 0) return cacheSqlite;
      return resultadoOnline || [];
    } catch (errRead) {
      const cacheSqlite = await lerFallbackSqlite();
      if (cacheSqlite.length > 0) return cacheSqlite;
      const cacheLocal = localDb.getVeiculos(departamentoId, tid, bloqueioEstritoSecretaria);
      if (cacheLocal.length > 0) return cacheLocal;
      throw errRead;
    }
  }

  public async buscarVeiculoPorMac(mac: string, tenantId?: string | number): Promise<Veiculo | null> {
    const macNorm = normalizarMacObdApi(mac);
    if (!macNorm) return null;
    const tid = tenantId || this.getTenantAtivoId();

    // 1. Consulta online no Supabase (dispositivos_rastreador.identificador_hardware + catálogo veiculos)
    if (isSupabaseConfigured && supabase) {
      try {
        const veicsOnline = await this.getVeiculos(undefined, tid);
        const matchOnline = veicsOnline.find(
          v => normalizarMacObdApi(v.obd_mac_bluetooth || v.bluetooth_mac_dispositivo || v.dispositivo?.mac_bluetooth || v.dispositivo?.identificador_hardware || v.dispositivo?.imei) === macNorm
        );
        if (matchOnline) return matchOnline;

        // Busca direta em dispositivos_rastreador caso o tenant não esteja filtrado localmente
        let qDisp = supabase
          .from('dispositivos_rastreador')
          .select('veiculo_id, tenant_id, identificador_hardware')
          .ilike('identificador_hardware', macNorm)
          .limit(1);
        if (tid) qDisp = qDisp.eq('tenant_id', String(tid));
        const { data: dispRows } = await qDisp;
        const veicIdEncontrado = dispRows?.[0]?.veiculo_id;
        if (veicIdEncontrado) {
          const { data: vRows } = await supabase
            .from('veiculos')
            .select('*')
            .eq('id', String(veicIdEncontrado))
            .limit(1);
          const r = vRows?.[0];
          if (r) {
            const veicResolvido: Veiculo = {
              id: r.id,
              tenant_id: r.tenant_id,
              dispositivo_id: r.dispositivo_id || null,
              motorista_id: r.motorista_id || r.motorista_padrao_id || null,
              departamento_id: r.departamento_id || null,
              numero_patrimonio: r.numero_patrimonio || r.patrimonio_numero || null,
              placa: String(r.placa || '').toUpperCase(),
              marca: r.marca || '',
              modelo: r.modelo || '',
              ano: Number(r.ano || r.ano_fabricacao) || 2024,
              cor: r.cor || 'Branco',
              chassi: r.chassi || '',
              renavam: r.renavam || '',
              tipo_combustivel: r.tipo_combustivel || 'Diesel S10',
              odometro_km: Number(r.odometro_km || r.odometro_atual_km || r.hodometro_atual) || 0,
              horimetro_horas: Number(r.horimetro_horas || r.horimetro_atual) || 0,
              status_operacional: (r.status_operacional || 'desligado') as any,
              ultima_latitude: Number(r.ultima_latitude) || 0,
              ultima_longitude: Number(r.ultima_longitude) || 0,
              ultima_velocidade: Number(r.ultima_velocidade) || 0,
              ultimo_rumo: Number(r.ultimo_rumo) || 0,
              ultima_ignicao: r.ultima_ignicao ? 1 : 0,
              ultima_atualizacao: r.ultima_atualizacao || 'Agora',
              tipo_fonte_rastreamento: (r.modalidade_rastreamento || r.tipo_fonte_rastreamento || 'obd_bluetooth') as TipoFonteRastreamento,
              fonte_dado: 'obd_bluetooth',
              nome_bluetooth: r.bluetooth_nome_dispositivo || 'OBDII',
              bluetooth_nome_dispositivo: r.bluetooth_nome_dispositivo || 'OBDII',
              obd_mac_bluetooth: macNorm,
              bluetooth_mac_dispositivo: macNorm
            };
            sqliteStorage.salvarVeiculoCache(veicResolvido).catch(() => {});
            return veicResolvido;
          }
        }
      } catch (err) {
        console.warn('[SupabaseApiClient] Falha ao buscar viatura por MAC no Supabase (usando cache/SQLite):', err);
      }
    }

    // 2. Fallback offline no SQLite nativo
    if (sqliteStorage.isAvailable()) {
      const matchSqlite = await sqliteStorage.buscarVeiculoPorMacCache(macNorm, tid);
      if (matchSqlite) return matchSqlite;
    }

    // 3. Fallback no cache local em memória
    const locais = localDb.getVeiculos(undefined, tid);
    return (
      locais.find(
        v => normalizarMacObdApi(v.obd_mac_bluetooth || v.bluetooth_mac_dispositivo || v.dispositivo?.mac_bluetooth || v.dispositivo?.identificador_hardware || v.dispositivo?.imei) === macNorm
      ) || null
    );
  }

  /**
   * Executa UPSERT estrito em `dispositivos_rastreador` no Supabase evitando duplicatas:
   * - Normaliza `identificador_hardware` (trim + uppercase / MAC canônico)
   * - Procura registro existente por `(tenant_id, identificador_hardware)` ou `(tenant_id, veiculo_id, tipo_hardware/protocolo)`
   * - Se já existir dispositivo vinculado no mesmo tenant, executa UPDATE no registro existente em vez de INSERT
   * - Evita que sessões web/PWA criem duplicatas OBD2 quando já há hardware vinculado à viatura
   */
  private async upsertDispositivoRastreadorEstrito(params: {
    idSugerido: string;
    tenantId: string;
    veiculoId?: string | null;
    tipoHardware: 'OBD2_BLUETOOTH' | 'OBD2_4G' | 'CELULAR_GPS';
    identificadorHardware?: string | null;
    protocolo: string;
    statusConexao?: string;
    ultimaComunicacao?: string;
    evitarCriacaoPwaSeExistir?: boolean;
  }): Promise<string> {
    const tid = String(params.tenantId || '').trim();
    const veicId = params.veiculoId ? String(params.veiculoId).trim() : null;
    const hwNorm = normalizarIdentificadorHardwareApi(params.identificadorHardware);
    const tipoHwNorm = String(params.tipoHardware || 'OBD2_BLUETOOTH').trim().toUpperCase();
    const protocoloNorm = String(params.protocolo || 'pwa_gps').trim().toLowerCase();
    const agoraIso = params.ultimaComunicacao || new Date().toISOString();

    if (!isSupabaseConfigured || !supabase || !tid) {
      return params.idSugerido;
    }

    try {
      const { data: existentes } = await supabase
        .from('dispositivos_rastreador')
        .select('*')
        .eq('tenant_id', tid);

      const listaTenant: any[] = Array.isArray(existentes) ? existentes : [];

      const escolherMaisRecente = (candidatos: any[]): any | null => {
        if (!candidatos.length) return null;
        return [...candidatos].sort((a, b) => {
          const aMac = normalizarMacObdApi(a.identificador_hardware) ? 1 : 0;
          const bMac = normalizarMacObdApi(b.identificador_hardware) ? 1 : 0;
          if (bMac !== aMac) return bMac - aMac;
          const aHw = normalizarIdentificadorHardwareApi(a.identificador_hardware) ? 1 : 0;
          const bHw = normalizarIdentificadorHardwareApi(b.identificador_hardware) ? 1 : 0;
          if (bHw !== aHw) return bHw - aHw;
          const aTime = Date.parse(String(a.ultima_comunicacao || a.criado_em || '')) || 0;
          const bTime = Date.parse(String(b.ultima_comunicacao || b.criado_em || '')) || 0;
          return bTime - aTime;
        })[0];
      };

      // 1. Correspondência exata por (tenant_id, UPPER(TRIM(identificador_hardware)))
      const matchPorHardware = hwNorm
        ? escolherMaisRecente(
            listaTenant.filter(
              r => normalizarIdentificadorHardwareApi(r.identificador_hardware) === hwNorm
            )
          )
        : null;

      // 2. Correspondência por (tenant_id, veiculo_id, tipo_hardware/protocolo)
      const ehObdTipo = tipoHwNorm === 'OBD2_BLUETOOTH' || tipoHwNorm === 'OBD2_4G';
      const matchPorViatura = veicId
        ? escolherMaisRecente(
            listaTenant.filter(r => {
              if (String(r.veiculo_id || '') !== veicId) return false;
              const rTipo = String(r.tipo_hardware || '').trim().toUpperCase();
              const rProt = String(r.protocolo || '').trim().toLowerCase();
              if (ehObdTipo) {
                return rTipo === tipoHwNorm || rTipo.includes('OBD') || rProt === protocoloNorm;
              }
              return rTipo === tipoHwNorm || rProt === protocoloNorm;
            })
          )
        : null;

      // 3. Correspondência por ID sugerido
      const matchPorId = listaTenant.find(r => String(r.id) === String(params.idSugerido)) || null;

      const existente = matchPorHardware || matchPorViatura || matchPorId;

      if (existente) {
        // Se for chamada automática de sessão web/PWA e já houver hardware real vinculado à viatura,
        // apenas atualiza comunicação sem sobrescrever o identificador real nem duplicar o card.
        const hwExistente = normalizarIdentificadorHardwareApi(existente.identificador_hardware);
        const novoEhMacReal = Boolean(normalizarMacObdApi(hwNorm));
        const existenteEhMacReal = Boolean(normalizarMacObdApi(hwExistente));

        const hwFinal =
          novoEhMacReal
            ? hwNorm
            : existenteEhMacReal
            ? hwExistente
            : hwNorm || hwExistente || null;

        const updatePayload: Record<string, any> = {
          veiculo_id: veicId || existente.veiculo_id || null,
          tipo_hardware:
            params.evitarCriacaoPwaSeExistir && String(existente.tipo_hardware || '').toUpperCase().includes('OBD')
              ? existente.tipo_hardware
              : tipoHwNorm,
          identificador_hardware: hwFinal,
          protocolo:
            params.evitarCriacaoPwaSeExistir && existente.protocolo
              ? existente.protocolo
              : protocoloNorm,
          status_conexao: params.statusConexao || 'online',
          ultima_comunicacao: agoraIso
        };

        const { error: errUpd } = await supabase
          .from('dispositivos_rastreador')
          .update(updatePayload)
          .eq('id', String(existente.id));

        if (errUpd) {
          console.warn('[Supabase] Erro ao atualizar dispositivo_rastreador existente:', errUpd);
        }

        // Mantém veiculos.dispositivo_id alinhado ao registro canônico atualizado
        if (veicId) {
          await supabase
            .from('veiculos')
            .update({ dispositivo_id: String(existente.id) })
            .eq('id', veicId);
        }

        return String(existente.id);
      }

      // Evita que sessões web/PWA criem dispositivo OBD2 duplicado se já existir qualquer dispositivo na viatura
      if (params.evitarCriacaoPwaSeExistir && veicId) {
        const qualquerNaViatura = listaTenant.find(r => String(r.veiculo_id || '') === veicId);
        if (qualquerNaViatura) {
          return String(qualquerNaViatura.id);
        }
      }

      const insertPayload = {
        id: String(params.idSugerido),
        tenant_id: tid,
        veiculo_id: veicId,
        tipo_hardware: tipoHwNorm,
        identificador_hardware: hwNorm,
        protocolo: protocoloNorm,
        status_conexao: params.statusConexao || 'online',
        ultima_comunicacao: agoraIso,
        criado_em: agoraIso
      };

      const { error: errIns } = await supabase
        .from('dispositivos_rastreador')
        .upsert([insertPayload], { onConflict: 'id' });

      if (errIns) {
        console.warn('[Supabase] Erro ao inserir dispositivo_rastreador:', errIns);
      }

      if (veicId) {
        await supabase
          .from('veiculos')
          .update({ dispositivo_id: String(params.idSugerido) })
          .eq('id', veicId);
      }

      return String(params.idSugerido);
    } catch (err) {
      console.warn('[Supabase] Falha no upsert estrito de dispositivo_rastreador:', err);
      return params.idSugerido;
    }
  }

  /**
   * Vincula o endereço MAC do adaptador OBD2 Bluetooth conectado à viatura no Supabase
   * (dispositivos_rastreador.identificador_hardware + espelho opcional em veiculos)
   * e no cache local/SQLite nativo, sem bloquear o fluxo offline.
   */
  public async vincularMacObdVeiculo(veiculo: Veiculo, mac: string): Promise<boolean> {
    const macNorm = normalizarMacObdApi(mac);
    if (!veiculo?.id || !macNorm) return false;

    const tid = String(veiculo.tenant_id || this.getTenantAtivoId() || '');
    const dispIdSugerido =
      veiculo.dispositivo_id && String(veiculo.dispositivo_id) !== 'celular'
        ? String(veiculo.dispositivo_id)
        : `disp-obd-${veiculo.id}`;

    // 2. Persiste no Supabase com UPSERT estrito (atualiza registro existente em vez de duplicar)
    let dispIdCanonico = dispIdSugerido;
    if (isSupabaseConfigured && supabase && tid) {
      try {
        dispIdCanonico = await this.upsertDispositivoRastreadorEstrito({
          idSugerido: dispIdSugerido,
          tenantId: tid,
          veiculoId: String(veiculo.id),
          tipoHardware: 'OBD2_BLUETOOTH',
          identificadorHardware: macNorm,
          protocolo: 'pwa_gps',
          statusConexao: 'online'
        });

        await supabase
          .from('veiculos')
          .update({
            dispositivo_id: dispIdCanonico,
            atualizado_em: new Date().toISOString()
          })
          .eq('id', String(veiculo.id));

        try {
          await supabase
            .from('veiculos')
            .update({ bluetooth_mac_dispositivo: macNorm })
            .eq('id', String(veiculo.id));
        } catch {}
      } catch (err) {
        console.warn('[SupabaseApiClient] Aviso ao sincronizar vínculo MAC OBD2 no Supabase (mantido no SQLite):', err);
      }
    }

    const veiculoAtualizado: Veiculo = {
      ...veiculo,
      dispositivo_id: dispIdCanonico,
      tipo_fonte_rastreamento: veiculo.tipo_fonte_rastreamento || 'obd_bluetooth',
      obd_mac_bluetooth: macNorm,
      bluetooth_mac_dispositivo: macNorm,
      dispositivo: veiculo.dispositivo
        ? { ...veiculo.dispositivo, id: dispIdCanonico, identificador_hardware: macNorm, mac_bluetooth: macNorm, imei: macNorm }
        : undefined
    };

    // 1. Atualiza o cache em memória e o SQLite nativo (offline-first)
    localDb.editarVeiculo(veiculo.id, {
      dispositivo_id: dispIdCanonico,
      obd_mac_bluetooth: macNorm,
      bluetooth_mac_dispositivo: macNorm
    });
    sqliteStorage.salvarVeiculoCache(veiculoAtualizado).catch(() => {});

    return true;
  }

  public async cadastrarVeiculoComRastreador(
    veiculoData: Partial<Veiculo>,
    dispositivoData?: Partial<DispositivoRastreador>
  ): Promise<{ veiculo: Veiculo; dispositivo?: DispositivoRastreador }> {
    const tid = veiculoData.tenant_id || this.getTenantAtivoId();
    if (!tid) {
      throw new Error('Falha de isolamento multi-tenant: tenant_id é obrigatório para cadastrar veículo.');
    }
    const veicId = veiculoData.id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `veic-${Date.now()}`);
    const tipoFonte = dispositivoData?.tipo_fonte || veiculoData.tipo_fonte_rastreamento || 'obd2';
    const macBluetooth =
      normalizarMacObdApi(
        veiculoData.obd_mac_bluetooth ||
          veiculoData.bluetooth_mac_dispositivo ||
          dispositivoData?.mac_bluetooth ||
          dispositivoData?.identificador_hardware
      ) || null;
    let dispCriado: DispositivoRastreador | undefined;

    if (dispositivoData && (dispositivoData.imei || macBluetooth || tipoFonte === 'celular' || tipoFonte === 'obd_bluetooth' || dispositivoData.device_uuid)) {
      const dispId =
        tipoFonte === 'obd_bluetooth'
          ? `disp-obd-${veicId}`
          : (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `disp-${Date.now()}`);
      
      const sufixoUnico = (typeof crypto !== 'undefined' && crypto.randomUUID) 
        ? crypto.randomUUID().replace(/-/g, '').substring(0, 12).toUpperCase()
        : `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 10000)}`;

      const imeiTratado = macBluetooth
        ? macBluetooth
        : (dispositivoData.imei && dispositivoData.imei.trim() !== 'CEL-COMPARTILHADO' && !dispositivoData.imei.startsWith('BT-'))
        ? dispositivoData.imei.trim()
        : (
          tipoFonte === 'obd_bluetooth' ? `OBD-${sufixoUnico}` :
          tipoFonte === 'celular' ? `CEL-${sufixoUnico}` :
          (dispositivoData.imei?.trim() || `IMEI-${sufixoUnico}`)
        );

      dispCriado = {
        id: dispId,
        tenant_id: tid,
        veiculo_id: veicId,
        tipo_fonte: tipoFonte,
        device_uuid: dispositivoData.device_uuid || (tipoFonte === 'celular' ? `cel-${sufixoUnico.slice(-6).toLowerCase()}` : undefined),
        nome_bluetooth: dispositivoData.nome_bluetooth || veiculoData.nome_bluetooth || undefined,
        identificador_hardware: imeiTratado,
        mac_bluetooth: macBluetooth,
        imei: imeiTratado,
        modelo_hardware: dispositivoData.modelo_hardware || (tipoFonte === 'celular' ? 'PWA Mobile GPS' : tipoFonte === 'obd_bluetooth' ? 'OBD2 Bluetooth ELM327' : 'Teltonika FMB920 4G'),
        numero_chip_sim: dispositivoData.numero_chip_sim || (tipoFonte === 'celular' ? 'GPS Nativo / Web API' : tipoFonte === 'obd_bluetooth' ? 'Bluetooth BLE' : '+5511999990000'),
        operadora: dispositivoData.operadora || (tipoFonte === 'celular' ? 'Dados Móveis Celular' : tipoFonte === 'obd_bluetooth' ? 'Bluetooth BLE / Smartphone' : 'Vivo M2M 4G LTE'),
        protocolo: dispositivoData.protocolo || ((tipoFonte === 'celular' || tipoFonte === 'obd_bluetooth') ? 'pwa_gps' : 'teltonika'),
        porta_servidor: dispositivoData.porta_servidor || ((tipoFonte === 'celular' || tipoFonte === 'obd_bluetooth') ? 443 : 5027),
        status_conexao: 'online',
        ultima_comunicacao: new Date().toISOString().replace('T', ' ').substring(0, 19)
      };
    }

    const placa = (veiculoData.placa || 'BRA-0000').toUpperCase().trim();
    const marca = (veiculoData.marca || 'Genérica').trim();
    const modelo = (veiculoData.modelo || 'Modelo Padrão').trim();
    const ano = Number(veiculoData.ano) || 2024;
    const cor = (veiculoData.cor || 'Branco').trim();
    const chassi = (veiculoData.chassi || `9BW${Date.now()}`).trim();
    const renavam = (veiculoData.renavam || '01293847561').trim();
    const tipoCombustivel = veiculoData.tipo_combustivel || 'Diesel S10';
    const numeroPatrimonio = veiculoData.numero_patrimonio ? veiculoData.numero_patrimonio.trim() : null;
    const departamentoId = veiculoData.departamento_id || null;
    const motoristaId = veiculoData.motorista_id || null;
    const dispositivoId = dispCriado?.id || veiculoData.dispositivo_id || null;

    if (this.isConfigured) {
      const statements: Array<{ sql: string; params: any[] }> = [];

      // 1. Inserir Veículo
      statements.push({
        sql: `
          INSERT INTO veiculos (
            id, tenant_id, departamento_id, motorista_id, motorista_padrao_id, placa, chassi_renavam, marca, modelo,
            ano_fabricacao, ano, cor, chassi, renavam, tipo_combustivel, consumo_medio_kml, preco_combustivel_atual, patrimonio_numero, numero_patrimonio,
            status_operacional, status, odometro_km, odometro_atual_km, tipo_fonte_rastreamento, fonte_dado, precisao_gps,
            capturado_em, sincronizado_em, criado_em, ultima_atualizacao,
            ultima_latitude, ultima_longitude, ultima_velocidade, ultimo_rumo, ultima_ignicao,
            ultima_temperatura_motor, ultimo_rpm, ultima_tensao_bateria, dispositivo_id, foto_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'parado_ligado', 'ativo', ?, ?, ?, ?, ?, datetime('now'), datetime('now'), datetime('now'), 'Agora', ?, ?, 0, 0, 1, ?, ?, ?, ?, ?);
        `,
        params: [
          veicId, tid, departamentoId, motoristaId, motoristaId, placa, chassi, marca, modelo,
          ano, ano, cor, chassi, renavam, tipoCombustivel,
          veiculoData.consumo_medio_kml !== undefined ? Number(veiculoData.consumo_medio_kml) : 12.0,
          veiculoData.preco_combustivel_atual !== undefined ? Number(veiculoData.preco_combustivel_atual) : 5.89,
          numeroPatrimonio, numeroPatrimonio,
          Number(veiculoData.odometro_km) || 0, Number(veiculoData.odometro_km) || 0,
          tipoFonte, tipoFonte === 'celular' ? 'celular' : 'obd2', tipoFonte === 'celular' ? 5 : 2,
          veiculoData.ultima_latitude || 0, veiculoData.ultima_longitude || 0,
          tipoFonte === 'celular' ? null : 84,
          tipoFonte === 'celular' ? null : 700,
          tipoFonte === 'celular' ? null : 14.2,
          dispositivoId,
          veiculoData.foto_url || null
        ]
      });

      // 2. Inserir Rastreador (se habilitado)
      if (dispCriado) {
        statements.push({
          sql: `
            INSERT INTO dispositivos_rastreador (
              id, tenant_id, veiculo_id, imei, modelo_hardware, modelo_aparelho, operadora_chip, operadora, tipo_fonte,
              device_uuid, status, status_conexao, protocolo, protocolo_comunicacao, porta_servidor, numero_chip_sim, criado_em
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ativo', 'online', ?, ?, ?, ?, datetime('now'));
          `,
          params: [
            dispCriado.id, tid, veicId, dispCriado.imei, dispCriado.modelo_hardware, dispCriado.modelo_hardware,
            dispCriado.operadora, dispCriado.operadora, dispCriado.tipo_fonte, dispCriado.device_uuid || null,
            dispCriado.protocolo, dispCriado.protocolo, dispCriado.porta_servidor, dispCriado.numero_chip_sim
          ]
        });
      }

      const d1Action = async () => {
        for (const st of statements) {
          const res = await this.executeD1Http(st.sql, st.params);
          if (!res.success) {
            throw new Error(`Supabase / Cache Local: ${res.error}`);
          }
        }
        return true;
      };

      const supabaseAction = async () => {
        if (!isSupabaseConfigured || !supabase) return;
        const payloadSupabase: Record<string, any> = {
          id: String(veicId),
          tenant_id: String(tid),
          departamento_id: departamentoId ? String(departamentoId) : null,
          motorista_id: motoristaId ? String(motoristaId) : null,
          motorista_padrao_id: motoristaId ? String(motoristaId) : null,
          placa,
          chassi,
          renavam,
          marca,
          modelo,
          ano,
          ano_fabricacao: ano,
          cor,
          tipo_combustivel: tipoCombustivel,
          consumo_medio_kml: veiculoData.consumo_medio_kml !== undefined ? Number(veiculoData.consumo_medio_kml) : 12.0,
          preco_combustivel_atual: veiculoData.preco_combustivel_atual !== undefined ? Number(veiculoData.preco_combustivel_atual) : 5.89,
          numero_patrimonio: numeroPatrimonio,
          patrimonio_numero: numeroPatrimonio,
          status_operacional: 'parado_ligado',
          status: 'ativo',
          odometro_km: Number(veiculoData.odometro_km) || 0,
          odometro_atual_km: Number(veiculoData.odometro_km) || 0,
          hodometro_atual: Number(veiculoData.odometro_km) || 0,
          modalidade_rastreamento: tipoFonte,
          bluetooth_nome_dispositivo: veiculoData.bluetooth_nome_dispositivo || veiculoData.nome_bluetooth || (tipoFonte === 'obd_bluetooth' ? 'OBDII' : null),
          viatura_compartilhada: veiculoData.viatura_compartilhada !== undefined ? (veiculoData.viatura_compartilhada ? 1 : 0) : (veiculoData.uso_compartilhado ? 1 : 0),
          velocidade_minima_corte: veiculoData.velocidade_minima_corte !== undefined ? Number(veiculoData.velocidade_minima_corte) : (Number(veiculoData.velocidade_minima_rastreio) || 3.0),
          foto_url: veiculoData.foto_url || null,
          dispositivo_id: dispositivoId ? String(dispositivoId) : null,
          ultima_latitude: veiculoData.ultima_latitude || 0,
          ultima_longitude: veiculoData.ultima_longitude || 0,
          ultima_velocidade: 0,
          ultimo_rumo: 0,
          ultima_ignicao: 1,
          ultima_temperatura_motor: tipoFonte === 'celular' ? null : 84.0,
          ultimo_rpm: tipoFonte === 'celular' ? null : 700,
          ultima_tensao_bateria: tipoFonte === 'celular' ? null : 14.2,
          ultima_atualizacao: new Date().toISOString(),
          criado_em: new Date().toISOString(),
          atualizado_em: new Date().toISOString()
        };

        const { error: sbVeicErr } = await supabase.from('veiculos').upsert([payloadSupabase], { onConflict: 'id' });
        if (sbVeicErr) {
          console.warn('[Supabase] Erro ao cadastrar veiculo:', sbVeicErr);
        }

        // Espelho opcional caso a coluna dedicada bluetooth_mac_dispositivo já exista no schema Supabase
        if (macBluetooth) {
          try {
            await supabase
              .from('veiculos')
              .update({ bluetooth_mac_dispositivo: macBluetooth })
              .eq('id', String(veicId));
          } catch {}
        }

        if (dispCriado) {
          await this.upsertDispositivoRastreadorEstrito({
            idSugerido: String(dispCriado.id),
            tenantId: String(tid),
            veiculoId: String(veicId),
            tipoHardware:
              tipoFonte === 'obd_bluetooth'
                ? 'OBD2_BLUETOOTH'
                : tipoFonte === 'celular'
                ? 'CELULAR_GPS'
                : 'OBD2_4G',
            identificadorHardware: normalizarIdentificadorHardwareApi(macBluetooth || dispCriado.imei),
            protocolo: dispCriado.protocolo || 'pwa_gps',
            statusConexao: 'online'
          });
        }
      };

      await dbRouter.executeWrite(d1Action, supabaseAction);
    }

    const novoVeic: Veiculo = {
      id: veicId,
      tenant_id: tid,
      dispositivo_id: dispositivoId,
      motorista_id: motoristaId,
      departamento_id: departamentoId,
      numero_patrimonio: numeroPatrimonio,
      placa,
      marca,
      modelo,
      ano,
      cor,
      chassi,
      renavam,
      tipo_combustivel: tipoCombustivel,
      odometro_km: Number(veiculoData.odometro_km) || 0,
      horimetro_horas: 0,
      status_operacional: 'parado_ligado',
      ultima_latitude: veiculoData.ultima_latitude || 0,
      ultima_longitude: veiculoData.ultima_longitude || 0,
      ultima_velocidade: 0,
      ultimo_rumo: 0,
      ultima_ignicao: 1,
      ultima_temperatura_motor: tipoFonte === 'celular' ? (undefined as any) : 84.0,
      ultimo_rpm: tipoFonte === 'celular' ? (undefined as any) : 700,
      ultima_tensao_bateria: tipoFonte === 'celular' ? (undefined as any) : 14.2,
      tipo_fonte_rastreamento: tipoFonte,
      fonte_dado: tipoFonte === 'obd_bluetooth' ? 'obd_bluetooth' : (tipoFonte === 'celular' ? 'celular' : 'obd2'),
      precisao_gps: tipoFonte === 'celular' ? 5 : 2,
      capturado_em: new Date().toISOString(),
      sincronizado_em: new Date().toISOString(),
      ultima_atualizacao: 'Agora',
      nome_bluetooth: veiculoData.nome_bluetooth || veiculoData.bluetooth_nome_dispositivo || (tipoFonte === 'obd_bluetooth' ? 'OBDII' : null),
      bluetooth_nome_dispositivo: veiculoData.bluetooth_nome_dispositivo || veiculoData.nome_bluetooth || (tipoFonte === 'obd_bluetooth' ? 'OBDII' : null),
      obd_mac_bluetooth: macBluetooth,
      bluetooth_mac_dispositivo: macBluetooth,
      velocidade_minima_rastreio: Number(veiculoData.velocidade_minima_rastreio) || 3.0,
      foto_url: veiculoData.foto_url || undefined,
      dispositivo: dispCriado
    };

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`frotas360_vel_min_${veicId}`, String(veiculoData.velocidade_minima_rastreio || 3.0));
    }

    localDb.salvarVeiculo(novoVeic);
    sqliteStorage.salvarVeiculoCache(novoVeic).catch(() => {});
    if (dispCriado) {
      localDb.setDispositivos(deduplicarDispositivosRastreador([...localDb.getDispositivos(), dispCriado]), tid);
    }

    return { veiculo: novoVeic, dispositivo: dispCriado };
  }

  public async editarVeiculo(
    id: string | number, 
    veiculoData: Partial<Veiculo>,
    dispositivoData?: Partial<DispositivoRastreador>
  ): Promise<boolean> {
    const tid = veiculoData.tenant_id || this.getTenantAtivoId();
    const placa = (veiculoData.placa || '').toUpperCase().trim();
    const marca = (veiculoData.marca || '').trim();
    const modelo = (veiculoData.modelo || '').trim();
    const ano = Number(veiculoData.ano) || 2024;
    const cor = (veiculoData.cor || 'Branco').trim();
    const tipoCombustivel = veiculoData.tipo_combustivel || 'Diesel S10';
    const numeroPatrimonio = veiculoData.numero_patrimonio ? veiculoData.numero_patrimonio.trim() : null;
    const departamentoId = veiculoData.departamento_id || null;
    const motoristaId = veiculoData.motorista_id || null;
    const tipoFonte = veiculoData.tipo_fonte_rastreamento || 'celular';
    const fonteDado = tipoFonte === 'obd_bluetooth' ? 'obd_bluetooth' : (tipoFonte === 'celular' ? 'celular' : 'obd2');
    const nomeBluetooth = veiculoData.nome_bluetooth ? veiculoData.nome_bluetooth.trim() : (tipoFonte === 'obd_bluetooth' ? 'OBDII' : null);
    const macBluetooth =
      normalizarMacObdApi(
        veiculoData.obd_mac_bluetooth ||
          veiculoData.bluetooth_mac_dispositivo ||
          dispositivoData?.mac_bluetooth ||
          dispositivoData?.identificador_hardware
      ) || null;
    const dispIdInformado = veiculoData.dispositivo_id && String(veiculoData.dispositivo_id) !== 'celular'
      ? String(veiculoData.dispositivo_id)
      : null;
    const dispositivoId =
      tipoFonte === 'obd_bluetooth'
        ? (dispIdInformado || `disp-obd-${id}`)
        : (veiculoData.dispositivo_id || (tipoFonte === 'celular' ? 'celular' : null));

    if (this.isConfigured) {
      const d1Action = async () => {
        const sql = `
          UPDATE veiculos SET 
            placa = ?, marca = ?, modelo = ?, ano = ?, ano_fabricacao = ?, cor = ?,
            tipo_combustivel = ?, consumo_medio_kml = ?, preco_combustivel_atual = ?,
            numero_patrimonio = ?, patrimonio_numero = ?,
            departamento_id = ?, motorista_id = ?, motorista_padrao_id = ?,
            tipo_fonte_rastreamento = ?, fonte_dado = ?, dispositivo_id = COALESCE(?, dispositivo_id, 'celular'),
            foto_url = CASE WHEN ? = 1 THEN ? ELSE foto_url END,
            status = 'ativo',
            sincronizado_em = datetime('now')
          WHERE id = ?;
        `;
        const res = await this.executeD1Http(sql, [
          placa,
          marca,
          modelo,
          ano,
          ano,
          cor,
          tipoCombustivel,
          veiculoData.consumo_medio_kml !== undefined ? Number(veiculoData.consumo_medio_kml) : 12.0,
          veiculoData.preco_combustivel_atual !== undefined ? Number(veiculoData.preco_combustivel_atual) : 5.89,
          numeroPatrimonio,
          numeroPatrimonio,
          departamentoId,
          motoristaId,
          motoristaId,
          tipoFonte,
          fonteDado,
          dispositivoId,
          veiculoData.foto_url !== undefined ? 1 : 0,
          veiculoData.foto_url || null,
          id
        ]);
        if (!res.success) {
          throw new Error(`Supabase / Cache Local: ${res.error}`);
        }

        // Se houver dados de hardware do dispositivo cadastrado/atualizado OU se a modalidade for obd_bluetooth / obd2
        if ((tipoFonte === 'obd_bluetooth' || tipoFonte === 'obd2' || tipoFonte === 'obd_4g' || (dispositivoData && dispositivoData.imei)) && tid) {
          const dispImei = dispositivoData?.imei?.trim() || `OBD-${String(id).slice(-6).toUpperCase()}`;
          const dispModelo = tipoFonte === 'obd_bluetooth' ? 'OBD2 Bluetooth (ELM327)' : (dispositivoData?.modelo_hardware || 'Rastreador OBD2 4G');
          const dispProtocolo = tipoFonte === 'obd_bluetooth' ? 'pwa_gps' : (dispositivoData?.protocolo || 'teltonika');
          const dispOperadora = tipoFonte === 'obd_bluetooth' ? 'Bluetooth BLE' : (dispositivoData?.operadora || 'Vivo M2M 4G LTE');

          const sqlDispUpsert = `
            INSERT INTO dispositivos_rastreador (
              id, tenant_id, veiculo_id, imei, modelo_hardware, modelo_aparelho, operadora_chip, operadora, tipo_fonte,
              status, status_conexao, protocolo, protocolo_comunicacao, porta_servidor, criado_em
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ativo', 'online', ?, ?, 5027, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
              veiculo_id = excluded.veiculo_id,
              tipo_fonte = excluded.tipo_fonte,
              modelo_hardware = excluded.modelo_hardware,
              modelo_aparelho = excluded.modelo_aparelho;
          `;
          const dispId = dispositivoData?.id || veiculoData.dispositivo_id || `disp-${id}`;
          await this.executeD1Http(sqlDispUpsert, [
            dispId,
            tid,
            id,
            dispImei,
            dispModelo,
            dispModelo,
            dispOperadora,
            dispOperadora,
            tipoFonte,
            dispProtocolo,
            dispProtocolo
          ]);
        }
        return true;
      };

      const supabaseAction = async () => {
        if (!isSupabaseConfigured || !supabase) return;
        const payloadSupabase: Record<string, any> = {
          placa,
          marca,
          modelo,
          ano,
          ano_fabricacao: ano,
          cor,
          tipo_combustivel: tipoCombustivel,
          consumo_medio_kml: veiculoData.consumo_medio_kml !== undefined ? Number(veiculoData.consumo_medio_kml) : 12.0,
          preco_combustivel_atual: veiculoData.preco_combustivel_atual !== undefined ? Number(veiculoData.preco_combustivel_atual) : 5.89,
          numero_patrimonio: numeroPatrimonio,
          patrimonio_numero: numeroPatrimonio,
          departamento_id: departamentoId ? String(departamentoId) : null,
          motorista_id: motoristaId ? String(motoristaId) : null,
          motorista_padrao_id: motoristaId ? String(motoristaId) : null,
          modalidade_rastreamento: tipoFonte,
          bluetooth_nome_dispositivo: veiculoData.bluetooth_nome_dispositivo || veiculoData.nome_bluetooth || (tipoFonte === 'obd_bluetooth' ? 'OBDII' : null),
          viatura_compartilhada: veiculoData.viatura_compartilhada !== undefined ? (veiculoData.viatura_compartilhada ? 1 : 0) : (veiculoData.uso_compartilhado ? 1 : 0),
          velocidade_minima_corte: veiculoData.velocidade_minima_corte !== undefined ? Number(veiculoData.velocidade_minima_corte) : (Number(veiculoData.velocidade_minima_rastreio) || 3.0),
          status: 'ativo',
          atualizado_em: new Date().toISOString()
        };

        if (veiculoData.foto_url !== undefined) {
          payloadSupabase.foto_url = veiculoData.foto_url || null;
        }
        if (veiculoData.odometro_km !== undefined) {
          payloadSupabase.odometro_km = Number(veiculoData.odometro_km);
          payloadSupabase.odometro_atual_km = Number(veiculoData.odometro_km);
          payloadSupabase.hodometro_atual = Number(veiculoData.odometro_km);
        }
        if (dispositivoId) {
          payloadSupabase.dispositivo_id = String(dispositivoId);
        }

        const { error: sbErr } = await supabase.from('veiculos').update(payloadSupabase).eq('id', String(id));
        if (sbErr) {
          console.warn('[Supabase] Erro ao editar veiculo:', sbErr);
        }

        // Persiste o endereço MAC / IMEI do rastreador com UPSERT estrito (UPDATE se já existir no tenant/viatura)
        if ((tipoFonte === 'obd_bluetooth' || Boolean(macBluetooth) || Boolean(dispositivoData?.imei)) && tid) {
          const dispIdAlvo = String(dispositivoData?.id || dispositivoId || `disp-obd-${id}`);
          const fallbackHardwareId =
            normalizarIdentificadorHardwareApi(dispositivoData?.imei) ||
            `OBD-${String(placa || id).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase()}`;

          await this.upsertDispositivoRastreadorEstrito({
            idSugerido: dispIdAlvo,
            tenantId: String(tid),
            veiculoId: String(id),
            tipoHardware:
              tipoFonte === 'obd_bluetooth'
                ? 'OBD2_BLUETOOTH'
                : tipoFonte === 'celular'
                ? 'CELULAR_GPS'
                : 'OBD2_4G',
            identificadorHardware: normalizarIdentificadorHardwareApi(macBluetooth || fallbackHardwareId),
            protocolo: tipoFonte === 'obd_bluetooth' ? 'pwa_gps' : (dispositivoData?.protocolo || 'teltonika'),
            statusConexao: 'online'
          });
        }

        // Espelho opcional na tabela veiculos caso a coluna bluetooth_mac_dispositivo exista no schema
        try {
          await supabase
            .from('veiculos')
            .update({ bluetooth_mac_dispositivo: tipoFonte === 'obd_bluetooth' ? macBluetooth : null })
            .eq('id', String(id));
        } catch {}
      };

      await dbRouter.executeWrite(d1Action, supabaseAction);
    }

    const velMinFinal = veiculoData.velocidade_minima_rastreio !== undefined 
      ? Number(veiculoData.velocidade_minima_rastreio) 
      : (Number(typeof localStorage !== 'undefined' ? localStorage.getItem(`frotas360_vel_min_${id}`) : null) || 3.0);

    const veicEditadoLocal: Partial<Veiculo> = {
      ...veiculoData,
      placa,
      marca,
      modelo,
      ano,
      cor,
      tipo_combustivel: tipoCombustivel,
      numero_patrimonio: numeroPatrimonio,
      departamento_id: departamentoId,
      motorista_id: motoristaId,
      tipo_fonte_rastreamento: tipoFonte,
      fonte_dado: fonteDado,
      nome_bluetooth: nomeBluetooth,
      bluetooth_nome_dispositivo: nomeBluetooth,
      obd_mac_bluetooth: tipoFonte === 'obd_bluetooth' ? macBluetooth : null,
      bluetooth_mac_dispositivo: tipoFonte === 'obd_bluetooth' ? macBluetooth : null,
      dispositivo_id: dispositivoId || 'celular',
      status: 'ativo',
      velocidade_minima_rastreio: velMinFinal
    };

    localDb.editarVeiculo(id, veicEditadoLocal);

    const veicAtualizadoCache = localDb.getVeiculos().find(v => String(v.id) === String(id));
    if (veicAtualizadoCache) {
      sqliteStorage.salvarVeiculoCache(veicAtualizadoCache).catch(() => {});
    } else if (tid) {
      sqliteStorage.salvarVeiculoCache({
        ...(veicEditadoLocal as Veiculo),
        id,
        tenant_id: tid
      }).catch(() => {});
    }

    if (tipoFonte === 'obd_bluetooth' && tid) {
      const dispIdAlvo = String(dispositivoData?.id || dispositivoId || `disp-obd-${id}`);
      const dispsAtuais = localDb.getDispositivos();
      const semAntigo = dispsAtuais.filter(d => String(d.id) !== dispIdAlvo);
      const dispAtualizado: DispositivoRastreador = {
        id: dispIdAlvo,
        tenant_id: tid,
        veiculo_id: id,
        tipo_fonte: 'obd_bluetooth',
        nome_bluetooth: nomeBluetooth || 'OBDII',
        identificador_hardware: macBluetooth || `OBD-${String(placa || id).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase()}`,
        mac_bluetooth: macBluetooth,
        imei: macBluetooth || `OBD-${String(placa || id).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase()}`,
        modelo_hardware: `OBD2 Bluetooth ELM327 (${nomeBluetooth || 'OBDII'})`,
        numero_chip_sim: 'BLE Virtual',
        operadora: 'Bluetooth BLE / Smartphone',
        protocolo: 'pwa_gps',
        porta_servidor: 443,
        status_conexao: 'online',
        ultima_comunicacao: new Date().toISOString(),
        veiculo_placa: placa,
        veiculo_modelo: `${marca} ${modelo}`.trim()
      };
      localDb.setDispositivos(deduplicarDispositivosRastreador([...semAntigo, dispAtualizado]), tid);
    }

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`frotas360_vel_min_${id}`, String(velMinFinal));
    }

    return true;
  }

  public async excluirVeiculo(id: string | number): Promise<boolean> {
    const d1Action = async (): Promise<boolean> => {
      if (this.isConfigured) {
        // 1. Excluir rastreadores vinculados
        await this.executeD1Http('DELETE FROM dispositivos_rastreador WHERE veiculo_id = ?;', [id]);
        // 2. Excluir veículo
        const res = await this.executeD1Http('DELETE FROM veiculos WHERE id = ?;', [id]);
        if (!res.success) {
          throw new Error(`Supabase / Cache Local: ${res.error}`);
        }
      }
      return true;
    };

    const supabaseAction = async (): Promise<boolean> => {
      if (!supabase) return false;
      try {
        // 1. Desvincular ou excluir dispositivos associados ao veículo no Supabase
        await supabase
          .from('dispositivos_rastreador')
          .delete()
          .eq('veiculo_id', String(id));

        // 2. Excluir o veículo no Supabase
        const { error: erroSupabase } = await supabase
          .from('veiculos')
          .delete()
          .eq('id', String(id));

        if (erroSupabase) {
          console.warn('[Supabase excluirVeiculo] Erro ao excluir veículo:', erroSupabase);
          throw erroSupabase;
        }
        return true;
      } catch (err) {
        console.warn('[Supabase excluirVeiculo] Exceção na exclusão:', err);
        throw err;
      }
    };

    const sucesso = await dbRouter.executeWrite(d1Action, supabaseAction);
    localDb.excluirVeiculo(id);
    return sucesso;
  }

  public async salvarVeiculo(veiculo: Veiculo): Promise<Veiculo> {
    const todos = await this.getVeiculos();
    const existe = todos.some(v => String(v.id) === String(veiculo.id));
    if (existe) {
      await this.editarVeiculo(veiculo.id, veiculo);
      return veiculo;
    } else {
      const res = await this.cadastrarVeiculoComRastreador(veiculo);
      return res.veiculo;
    }
  }

  public async assumirViatura(
    veiculoId: string | number,
    motoristaId: string | number,
    motoristaNome: string,
    deviceUuid: string
  ): Promise<boolean> {
    localDb.assumirViatura(veiculoId, motoristaId, motoristaNome, deviceUuid);

    if (this.isConfigured) {
      try {
        const sql = `
          UPDATE veiculos SET 
            motorista_id = ?, 
            status_operacional = 'em_transito', 
            status = 'ativo',
            ultima_ignicao = 1,
            ultima_atualizacao = datetime('now')
          WHERE id = ?;
        `;
        await this.executeD1Http(sql, [motoristaId, veiculoId]);
      } catch (err) {
        console.warn('[SupabaseApiClient] Falha ao registrar início de turno no Supabase/Cache:', err);
      }
    }
    return true;
  }

  /**
   * Atualização direta e granular de status e telemetria operacional de uma viatura na tabela veiculos
   */
  public async atualizarStatusVeiculo(
    veiculoId: string | number,
    dados: {
      status_operacional?: string;
      status?: string;
      motorista_id?: string | number | null;
      ultima_ignicao?: number;
      ultimo_rpm?: number;
      ultima_latitude?: number | null;
      ultima_longitude?: number | null;
      ultima_velocidade?: number;
      ultimo_rumo?: number;
      ultima_atualizacao?: string;
    }
  ): Promise<boolean> {
    if (this.isConfigured) {
      const d1Action = async () => {
        try {
          const sets: string[] = [];
          const params: any[] = [];

          if (dados.status_operacional !== undefined) {
            sets.push('status_operacional = ?');
            params.push(dados.status_operacional);
          }
          if (dados.status !== undefined) {
            sets.push('status = ?');
            params.push(dados.status);
          }
          if (dados.motorista_id !== undefined) {
            sets.push('motorista_id = ?');
            params.push(dados.motorista_id !== null ? String(dados.motorista_id) : null);
            if (dados.motorista_id === null) {
              sets.push('motorista_padrao_id = NULL');
            }
          }
          if (dados.ultima_ignicao !== undefined) {
            sets.push('ultima_ignicao = ?');
            params.push(Number(dados.ultima_ignicao));
          }
          if (dados.ultimo_rpm !== undefined) {
            sets.push('ultimo_rpm = ?');
            params.push(Number(dados.ultimo_rpm));
          }
          if (dados.ultima_latitude !== undefined) {
            sets.push('ultima_latitude = ?');
            params.push(dados.ultima_latitude !== null ? Number(dados.ultima_latitude) : null);
          }
          if (dados.ultima_longitude !== undefined) {
            sets.push('ultima_longitude = ?');
            params.push(dados.ultima_longitude !== null ? Number(dados.ultima_longitude) : null);
          }
          if (dados.ultima_velocidade !== undefined) {
            sets.push('ultima_velocidade = ?');
            params.push(Number(dados.ultima_velocidade));
          }
          if (dados.ultimo_rumo !== undefined) {
            sets.push('ultimo_rumo = ?');
            params.push(Number(dados.ultimo_rumo));
          }

          sets.push("ultima_atualizacao = datetime('now')");
          sets.push("sincronizado_em = datetime('now')");

          params.push(String(veiculoId));

          const sql = `UPDATE veiculos SET ${sets.join(', ')} WHERE id = ?;`;
          await this.executeD1Http(sql, params);
          return true;
        } catch (err) {
          console.warn('[SupabaseApiClient] Falha ao atualizarStatusVeiculo no Supabase/Cache:', err);
          return false;
        }
      };

      const supabaseAction = async () => {
        if (!isSupabaseConfigured || !supabase) return;
        const updateSb: Record<string, any> = {
          atualizado_em: new Date().toISOString()
        };
        if (dados.status_operacional !== undefined) updateSb.status_operacional = dados.status_operacional;
        if (dados.status !== undefined) updateSb.status = dados.status;
        if (dados.motorista_id !== undefined) {
          updateSb.motorista_id = dados.motorista_id !== null ? String(dados.motorista_id) : null;
          if (dados.motorista_id === null) {
            updateSb.motorista_padrao_id = null;
          }
        }
        if (dados.ultima_ignicao !== undefined) updateSb.ultima_ignicao = Number(dados.ultima_ignicao);
        if (dados.ultimo_rpm !== undefined) updateSb.ultimo_rpm = Number(dados.ultimo_rpm);
        if (dados.ultima_latitude !== undefined) updateSb.ultima_latitude = dados.ultima_latitude !== null ? Number(dados.ultima_latitude) : null;
        if (dados.ultima_longitude !== undefined) updateSb.ultima_longitude = dados.ultima_longitude !== null ? Number(dados.ultima_longitude) : null;
        if (dados.ultima_velocidade !== undefined) updateSb.ultima_velocidade = Number(dados.ultima_velocidade);
        if (dados.ultimo_rumo !== undefined) updateSb.ultimo_rumo = Number(dados.ultimo_rumo);
        updateSb.ultima_atualizacao = new Date().toISOString();

        const { error } = await supabase.from('veiculos').update(updateSb).eq('id', String(veiculoId));
        if (error) {
          console.warn('[Supabase] Falha ao atualizarStatusVeiculo no Supabase:', error);
        }
      };

      await dbRouter.executeWrite(d1Action, supabaseAction);
    }

    if (dados.ultima_latitude !== undefined && dados.ultima_longitude !== undefined && dados.ultima_latitude !== null && dados.ultima_longitude !== null) {
      localDb.atualizarLocalizacaoVeiculo(
        veiculoId,
        dados.ultima_latitude,
        dados.ultima_longitude,
        dados.ultima_velocidade || 0,
        dados.ultimo_rumo || 0
      );
    }

    return true;
  }

  public async finalizarTurno(veiculoId: string | number): Promise<boolean> {
    localDb.finalizarTurno(veiculoId);

    if (this.isConfigured) {
      try {
        const sql = `
          UPDATE veiculos SET 
            motorista_id = NULL,
            motorista_padrao_id = NULL,
            status_operacional = 'disponivel', 
            status = 'ativo',
            ultima_ignicao = 0,
            ultima_velocidade = 0,
            ultima_atualizacao = datetime('now'),
            sincronizado_em = datetime('now')
          WHERE id = ?;
        `;
        await this.executeD1Http(sql, [String(veiculoId)]);
      } catch (err) {
        console.warn('[SupabaseApiClient] Falha ao registrar término de turno no Supabase/Cache:', err);
      }
    }
    return true;
  }

  public async getAlertas(tenantId?: string | number): Promise<EventoAlerta[]> {
    const tid = tenantId || this.getTenantAtivoId();
    if (this.isConfigured) {
      try {
        const sql = 'SELECT * FROM eventos_alertas WHERE tenant_id = ? ORDER BY data_hora DESC;';
        const res = await this.executeD1Http<EventoAlerta>(sql, [tid]);
        if (res.success) {
          localDb.setAlertas(res.results || [], tid);
          return res.results || [];
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao carregar alertas do Supabase/Cache:', e);
      }
    }
    return localDb.getAlertas(tid);
  }

  public async reconhecerAlerta(alertaId: string | number, usuarioNome: string): Promise<boolean> {
    const ok = localDb.reconhecerAlerta(alertaId, usuarioNome);
    if (this.isConfigured) {
      try {
        const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
        await this.query(
          'UPDATE eventos_alertas SET reconhecido = 1, reconhecido_por = ?, data_reconhecimento = ? WHERE id = ?',
          [usuarioNome, now, alertaId]
        );
      } catch (err) {
        console.warn('Erro ao reconhecer alerta no Supabase/Cache:', err);
      }
    }
    return ok;
  }

  public async getPerfis(tenantId?: string | number): Promise<PerfilAcesso[]> {
    if (this.isConfigured) {
      try {
        const perfis = await this.query<PerfilAcesso>('SELECT * FROM perfis_acesso WHERE ativo = 1 ORDER BY nome_perfil ASC');
        if (perfis && perfis.length > 0) {
          // Atualiza o cache local com os registros reais do Supabase/Cache
          perfis.forEach(p => {
            localDb.criarPerfil({
              id: String(p.id),
              tenant_id: p.tenant_id,
              nome_perfil: p.nome_perfil,
              descricao: p.descricao,
              is_superadmin: p.is_superadmin ? 1 : 0,
              ativo: 1,
              criado_em: p.criado_em
            });
          });
          return perfis;
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao consultar perfis do Supabase/Cache:', e);
      }
    }
    return localDb.getPerfis();
  }

  public async criarPerfil(
    nome_perfil: string, 
    descricao: string = '', 
    tenantId?: string | number
  ): Promise<PerfilAcesso> {
    const tid = String(tenantId || this.getTenantAtivoId() || 'tenant-master');
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `perfil-${Date.now()}`;
    const criadoEm = new Date().toISOString();
    const nome = (nome_perfil || '').trim();
    const desc = (descricao || '').trim();

    if (!nome) {
      throw new Error('Informe o nome do perfil de acesso.');
    }
    if (!tid) {
      throw new Error('Falha de isolamento multi-tenant: tenant_id é obrigatório para cadastrar perfil.');
    }

    if (this.isConfigured) {
      // 1. Executa INSERT no Supabase / Cache Local com os parâmetros solicitados
      const sqlPerfil = `
        INSERT INTO perfis_acesso (
          id, 
          tenant_id, 
          nome_perfil, 
          descricao, 
          is_superadmin, 
          ativo, 
          criado_em
        ) VALUES (?, ?, ?, ?, 0, 1, ?);
      `;
      const res = await this.executeD1Http(sqlPerfil, [id, tid, nome, desc, criadoEm]);
      if (!res.success) {
        throw new Error(res.error || 'Falha ao inserir perfil no Supabase / Cache Local.');
      }

      // 2. Permissões Padrão: cria entradas zeradas na tabela perfil_permissoes_modulos
      const modulos = MODULOS_SISTEMA;
      const placeholders = modulos.map(() => '(?, ?, ?, ?, 0, 0, 0, 0, ?)').join(', ');
      const sqlPerms = `
        INSERT OR REPLACE INTO perfil_permissoes_modulos (
          tenant_id,
          perfil_id,
          modulo_chave,
          modulo_nome,
          pode_ver,
          pode_criar,
          pode_editar,
          pode_excluir,
          atualizado_em
        ) VALUES ${placeholders};
      `;
      const paramsPerms: any[] = [];
      modulos.forEach(mod => {
        paramsPerms.push(tid, id, mod.chave, mod.nome, criadoEm);
      });

      const resPerms = await this.executeD1Http(sqlPerms, paramsPerms);
      if (!resPerms.success) {
        console.warn('[SupabaseApiClient] Falha ao criar permissões iniciais no Supabase/Cache:', resPerms.error);
      }
    }

    const perfil = localDb.criarPerfil({
      id,
      tenant_id: tid,
      nome_perfil: nome,
      descricao: desc,
      is_superadmin: 0,
      ativo: 1,
      criado_em: criadoEm
    });

    // Salva permissões padrão locais zeradas
    const permissoesIniciais: PerfilPermissaoModulo[] = MODULOS_SISTEMA.map((mod, idx) => ({
      id: `perm-${id}-${idx + 1}`,
      perfil_id: id,
      modulo_chave: mod.chave,
      modulo_nome: mod.nome,
      pode_ver: 0,
      pode_criar: 0,
      pode_editar: 0,
      pode_excluir: 0
    }));
    localDb.upsertPermissoesBatch(permissoesIniciais);

    return perfil;
  }

  public async getPermissoesPorPerfil(perfilId: string | number, tenantId?: string | number): Promise<PerfilPermissaoModulo[]> {
    const pid = String(perfilId);
    const tid = tenantId ? String(tenantId) : '';

    if (this.isConfigured) {
      try {
        let sql = 'SELECT * FROM perfil_permissoes_modulos WHERE perfil_id = ?';
        const params: any[] = [pid];
        if (tid) {
          sql += ' AND tenant_id = ?';
          params.push(tid);
        }
        sql += ' ORDER BY id ASC;';

        const res = await this.executeD1Http<any>(sql, params);
        const rows = (res.success && res.results) ? res.results : [];

        if (rows.length > 0) {
          const mapped: PerfilPermissaoModulo[] = rows.map((r: any) => ({
            id: r.id,
            tenant_id: r.tenant_id,
            perfil_id: r.perfil_id,
            modulo_chave: r.modulo_chave,
            modulo_nome: r.modulo_nome,
            pode_ver: Number(r.pode_ver) === 1 || r.pode_ver === true,
            pode_criar: Number(r.pode_criar) === 1 || r.pode_criar === true,
            pode_editar: Number(r.pode_editar) === 1 || r.pode_editar === true,
            pode_excluir: Number(r.pode_excluir) === 1 || r.pode_excluir === true,
            atualizado_em: r.atualizado_em
          }));

          localDb.upsertPermissoesBatch(mapped);
          return mapped;
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao consultar permissões do Supabase/Cache:', e);
      }
    }

    return localDb.getPermissoesPorPerfil(pid, tid);
  }

  public async salvarPermissoesBatch(
    permissoes: PerfilPermissaoModulo[], 
    tenantId?: string | number,
    perfilId?: string | number
  ): Promise<boolean> {
    if (!permissoes || permissoes.length === 0) return true;

    const pid = String(perfilId || permissoes[0].perfil_id);
    const tid = String(tenantId || (permissoes[0] as any).tenant_id || this.getTenantAtivoId() || 'tenant-pmcv');

    // Atualiza cache local
    localDb.upsertPermissoesBatch(permissoes.map(p => ({
      ...p,
      perfil_id: pid,
      tenant_id: tid
    })));

    if (this.isConfigured) {
      try {
        const valuePlaceholders = permissoes.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, datetime(\'now\'))').join(', ');
        const sql = `
          INSERT INTO perfil_permissoes_modulos (
            tenant_id,
            perfil_id,
            modulo_chave,
            modulo_nome,
            pode_ver,
            pode_criar,
            pode_editar,
            pode_excluir,
            atualizado_em
          ) VALUES ${valuePlaceholders}
          ON CONFLICT(tenant_id, perfil_id, modulo_chave) DO UPDATE SET
            pode_ver = excluded.pode_ver,
            pode_criar = excluded.pode_criar,
            pode_editar = excluded.pode_editar,
            pode_excluir = excluded.pode_excluir,
            atualizado_em = datetime('now');
        `;

        const params: any[] = [];
        permissoes.forEach(p => {
          params.push(
            tid,
            pid,
            String(p.modulo_chave),
            String(p.modulo_nome),
            p.pode_ver ? 1 : 0,
            p.pode_criar ? 1 : 0,
            p.pode_editar ? 1 : 0,
            p.pode_excluir ? 1 : 0
          );
        });

        const res = await this.executeD1Http(sql, params);
        if (!res.success) {
          console.error('[SupabaseApi] Erro ao sincronizar lote de permissões no Supabase/Cache:', res.error);
          throw new Error(`Supabase / Cache Local: ${res.error}`);
        }
      } catch (err: any) {
        console.error('[SupabaseApi] Exceção ao sincronizar batch de permissões:', err);
        throw err;
      }
    }

    return true;
  }

  public async getParametrizacao(tenantId?: string | number): Promise<ParametrizacaoSistema> {
    const tid = String(tenantId || this.getTenantAtivoId() || 'tenant-pmcv');

    // 1. Tenta carregar prioritariamente do Supabase Nativo
    if (isSupabaseConfigured && supabase) {
      try {
        let query = supabase.from('parametrizacao_sistema').select('*');
        if (tid) {
          query = query.eq('tenant_id', tid);
        }
        let { data, error } = await query.limit(1).single();

        // Se não encontrou pelo tenantId específico, busca o primeiro registro (fallback tenant-pmcv)
        if ((error || !data) && tid !== 'tenant-pmcv') {
          const fb = await supabase.from('parametrizacao_sistema').select('*').limit(1).single();
          if (fb.data) {
            data = fb.data;
            error = null;
          }
        }

        if (data && !error) {
          const modoEncerramento = (data.modo_operacao === 'modo_b' || data.modo_encerramento_viagem === 'MODO_B_IMEDIATO')
            ? 'MODO_B_IMEDIATO'
            : 'MODO_A_PARADAS';

          const normalizado: ParametrizacaoSistema = {
            id: data.id || 'param-001',
            tenant_id: data.tenant_id || tid,
            nome_sistema: data.nome_sistema || 'Frotas 360',
            logo_url: data.logo_url || '',
            favicon_url: data.favicon_url || '',
            cor_primaria: data.cor_primaria || '#0284c7',
            cor_secundaria: data.cor_secundaria || '#4f46e5',
            cor_destaque: data.cor_destaque || '#10b981',
            modo_padrao_tema: (data.modo_padrao_tema as any) || 'dark',
            tempo_alerta_parada_minutos: Number(data.tempo_alerta_parada_minutos ?? 10),
            modo_operacao_corridas: (data.modo_operacao_corridas as any) || 'hibrido',
            tempo_tolerancia_desligado_minutos: Number(data.tempo_tolerancia_desligado_minutos ?? 10),
            modo_encerramento_viagem: (data.modo_encerramento_viagem as any) || modoEncerramento,
            modo_operacao: (data.modo_operacao as any) || (modoEncerramento === 'MODO_B_IMEDIATO' ? 'modo_b' : 'modo_a'),
            tolerancia_parada_minutos: Number(data.tolerancia_parada_minutos ?? 0),
            tolerancia_veiculo_parado_minutos: Number(data.tolerancia_veiculo_parado_minutos ?? 10),
            gatilho_disparo: data.gatilho_disparo || 'automatico_ignicao',
            preco_combustivel: Number(data.preco_combustivel ?? 3.94),
            tolerancia_motor_desligado_minutos: Number(data.tolerancia_motor_desligado_minutos ?? data.tempo_tolerancia_desligado_minutos ?? 10),
            modo_silencioso_ativo: Boolean(data.modo_silencioso_ativo ?? false),
            atualizado_em: data.atualizado_em || new Date().toISOString()
          };
          localDb.salvarParametrizacao(normalizado);
          return normalizado;
        }
      } catch (err) {
        console.warn('[Supabase Nativo] Falha ao consultar parametrizacao_sistema:', err);
      }
    }

    const local = localDb.getParametrizacao();
    return {
      ...local,
      tempo_alerta_parada_minutos: Number(local?.tempo_alerta_parada_minutos ?? 10),
      modo_operacao_corridas: (local?.modo_operacao_corridas as any) || 'hibrido',
      tempo_tolerancia_desligado_minutos: Number(local?.tempo_tolerancia_desligado_minutos ?? 10),
      modo_encerramento_viagem: local?.modo_encerramento_viagem || 'MODO_B_IMEDIATO',
      modo_operacao: local?.modo_operacao || 'modo_b',
      tolerancia_motor_desligado_minutos: Number(local?.tolerancia_motor_desligado_minutos ?? local?.tempo_tolerancia_desligado_minutos ?? 10),
      modo_silencioso_ativo: Boolean(local?.modo_silencioso_ativo ?? false)
    };
  }

  public async salvarParametrizacao(dados: Partial<ParametrizacaoSistema>): Promise<ParametrizacaoSistema> {
    const tid = String(dados.tenant_id || this.getTenantAtivoId() || 'tenant-pmcv');
    const modoOperacaoStr = dados.modo_operacao || (dados.modo_encerramento_viagem === 'MODO_A_PARADAS' ? 'modo_a' : 'modo_b');

    const atualizado = localDb.salvarParametrizacao({
      ...dados,
      tenant_id: tid,
      modo_operacao: modoOperacaoStr,
      tempo_alerta_parada_minutos: Number(dados.tempo_alerta_parada_minutos ?? localDb.getParametrizacao().tempo_alerta_parada_minutos ?? 10),
      modo_operacao_corridas: dados.modo_operacao_corridas ?? localDb.getParametrizacao().modo_operacao_corridas ?? 'hibrido',
      tempo_tolerancia_desligado_minutos: Number(dados.tempo_tolerancia_desligado_minutos ?? localDb.getParametrizacao().tempo_tolerancia_desligado_minutos ?? 10),
      modo_encerramento_viagem: dados.modo_encerramento_viagem ?? localDb.getParametrizacao().modo_encerramento_viagem ?? 'MODO_B_IMEDIATO',
      tolerancia_motor_desligado_minutos: Number(dados.tolerancia_motor_desligado_minutos ?? dados.tempo_tolerancia_desligado_minutos ?? localDb.getParametrizacao().tolerancia_motor_desligado_minutos ?? 10),
      modo_silencioso_ativo: typeof dados.modo_silencioso_ativo === 'boolean' ? dados.modo_silencioso_ativo : Boolean(localDb.getParametrizacao().modo_silencioso_ativo ?? false)
    });

    if (isSupabaseConfigured && supabase) {
      try {
        const payloadSupabase: any = {
          tenant_id: tid,
          nome_sistema: atualizado.nome_sistema,
          logo_url: atualizado.logo_url,
          favicon_url: atualizado.favicon_url,
          cor_primaria: atualizado.cor_primaria,
          cor_secundaria: atualizado.cor_secundaria,
          cor_destaque: atualizado.cor_destaque,
          modo_padrao_tema: atualizado.modo_padrao_tema,
          tempo_alerta_parada_minutos: Number(atualizado.tempo_alerta_parada_minutos ?? 10),
          modo_operacao_corridas: atualizado.modo_operacao_corridas || 'hibrido',
          tempo_tolerancia_desligado_minutos: Number(atualizado.tempo_tolerancia_desligado_minutos ?? 10),
          modo_operacao: modoOperacaoStr,
          modo_silencioso_ativo: Boolean(atualizado.modo_silencioso_ativo ?? false),
          atualizado_em: new Date().toISOString()
        };

        const { error } = await supabase
          .from('parametrizacao_sistema')
          .upsert([payloadSupabase], { onConflict: 'tenant_id' });

        if (error) {
          console.warn('[Supabase Nativo] Falha no upsert de parametrizacao_sistema:', error);
        }
      } catch (err) {
        console.warn('[Supabase Nativo] Exceção ao salvar parametrização:', err);
      }
    }

    return atualizado;
  }

  public async getMotoristas(tenantId?: string | number): Promise<Motorista[]> {
    const tid = tenantId || this.getTenantAtivoId();

    const d1Query = async (): Promise<Motorista[]> => {
      if (this.isConfigured) {
        try {
          const sql = 'SELECT * FROM motoristas WHERE tenant_id = ? ORDER BY nome ASC;';
          const res = await this.executeD1Http<any>(sql, [tid]);
          if (res.success && res.results) {
            return res.results.map(r => ({
              id: r.id,
              tenant_id: r.tenant_id,
              departamento_id: r.departamento_id || null,
              nome: r.nome || r.nome_completo || 'Sem Nome',
              cpf: r.cpf || '',
              cnh_numero: r.cnh_numero || r.cnh || '',
              cnh_categoria: r.cnh_categoria || r.categoria_cnh || 'B',
              cnh_validade: r.cnh_validade || '',
              rfid_tag: r.rfid_tag || r.tag_rfid || '',
              telefone: r.telefone || '',
              token_acesso: r.token_acesso || r.token || `tok-${r.id}`,
              status: (r.status || (r.ativo ? 'ativo' : 'inativo')) as any,
              foto_url: r.foto_url || undefined,
              criado_em: r.criado_em || new Date().toISOString()
            }));
          }
        } catch (e) {
          console.warn('[SupabaseApiClient] Falha ao carregar motoristas do Supabase/Cache:', e);
        }
      }
      return localDb.getMotoristas(tid);
    };

    const supabaseQuery = async (): Promise<Motorista[]> => {
      if (!isSupabaseConfigured || !supabase) return d1Query();
      try {
        let query = supabase.from('motoristas').select('*').order('nome', { ascending: true });
        if (tid) query = query.eq('tenant_id', String(tid));
        const { data, error } = await query;
        if (!error && data && data.length > 0) {
          return data.map((r: any) => ({
            id: r.id,
            tenant_id: r.tenant_id,
            departamento_id: r.departamento_id || null,
            nome: r.nome || r.nome_completo || 'Sem Nome',
            cpf: r.cpf || '',
            cnh_numero: r.cnh_numero || r.cnh || '',
            cnh_categoria: r.cnh_categoria || r.categoria_cnh || 'B',
            cnh_validade: r.cnh_validade || '',
            rfid_tag: r.rfid_tag || r.tag_rfid || '',
            telefone: r.telefone || '',
            token_acesso: r.token_acesso || r.token || `tok-${r.id}`,
            status: (r.status || (r.ativo ? 'ativo' : 'inativo')) as any,
            foto_url: r.foto_url || undefined,
            criado_em: r.criado_em || new Date().toISOString()
          }));
        }
      } catch (e) {
        console.warn('[Supabase] Falha ao consultar motoristas no Supabase:', e);
      }
      return d1Query();
    };

    const mots = await dbRouter.executeRead(d1Query, supabaseQuery);
    if (mots && mots.length > 0) {
      localDb.setMotoristas(mots, tid);
    }
    return mots;
  }

  public async salvarMotorista(motoristaData: Partial<Motorista>): Promise<Motorista> {
    const tid = motoristaData.tenant_id || this.getTenantAtivoId();
    if (!tid) {
      throw new Error('Falha de isolamento multi-tenant: tenant_id é obrigatório para cadastrar motorista.');
    }
    const id = motoristaData.id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `mot-${Date.now()}`);
    const nome = (motoristaData.nome || 'Novo Motorista').trim();
    const cpf = (motoristaData.cpf || '').trim();
    const cnhNumero = (motoristaData.cnh_numero || '').trim();
    const cnhCategoria = motoristaData.cnh_categoria || 'B';
    const cnhValidade = motoristaData.cnh_validade || '2029-01-01';
    const rfidTag = (motoristaData.rfid_tag || `RFID-${Date.now().toString().slice(-4)}`).trim();
    const telefone = (motoristaData.telefone || '').trim();
    const departamentoId = motoristaData.departamento_id || null;
    const tokenAcesso = motoristaData.token_acesso || `tok-${id}`;

    const novo: Motorista = {
      id,
      tenant_id: tid,
      departamento_id: departamentoId,
      nome,
      cpf,
      cnh_numero: cnhNumero,
      cnh_categoria: cnhCategoria,
      cnh_validade: cnhValidade,
      rfid_tag: rfidTag,
      telefone,
      token_acesso: tokenAcesso,
      status: 'ativo',
      foto_url: motoristaData.foto_url || undefined,
      criado_em: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };

    if (this.isConfigured) {
      const d1Action = async () => {
        const sql = `
          INSERT OR REPLACE INTO motoristas (
            id, tenant_id, departamento_id, nome, nome_completo, cpf, cnh_numero, cnh,
            cnh_categoria, categoria_cnh, cnh_validade, rfid_tag, tag_rfid, telefone, token_acesso, ativo, status, foto_url, criado_em
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'ativo', ?, datetime('now'));
        `;
        const res = await this.executeD1Http(sql, [
          id, tid, departamentoId, nome, nome, cpf, cnhNumero, cnhNumero,
          cnhCategoria, cnhCategoria, cnhValidade, rfidTag, rfidTag, telefone, tokenAcesso,
          motoristaData.foto_url || null
        ]);
        if (!res.success) {
          throw new Error(`Supabase / Cache Local: ${res.error}`);
        }
        return true;
      };

      const supabaseAction = async () => {
        if (!isSupabaseConfigured || !supabase) return;
        const payloadSupabase = {
          id: String(id),
          tenant_id: String(tid),
          departamento_id: departamentoId ? String(departamentoId) : null,
          nome,
          nome_completo: nome,
          cpf,
          cnh_numero: cnhNumero,
          cnh: cnhNumero,
          cnh_categoria: cnhCategoria,
          cnh_validade: cnhValidade,
          rfid_tag: rfidTag,
          tag_rfid: rfidTag,
          telefone,
          token_acesso: tokenAcesso,
          token_autenticacao: tokenAcesso,
          status: 'ativo',
          ativo: 1,
          foto_url: motoristaData.foto_url || null,
          criado_em: new Date().toISOString()
        };

        const { error } = await supabase.from('motoristas').upsert([payloadSupabase], { onConflict: 'id' });
        if (error) {
          console.warn('[Supabase] Erro ao salvar motorista:', error);
        }
      };

      await dbRouter.executeWrite(d1Action, supabaseAction);
    }

    localDb.salvarMotorista(novo);
    return novo;
  }

  public async buscarMotoristaPorToken(token: string): Promise<Motorista | null> {
    const t = (token || '').trim();
    if (!t) return null;

    const temPrefixoTok = t.toLowerCase().startsWith('tok-');
    const idSemPrefixo = temPrefixoTok ? t.slice(4).trim() : t;
    const tokenComPrefixo = temPrefixoTok ? t : `tok-${t}`;

    const isMotoristaAtivo = (r: any): boolean => {
      if (!r) return false;
      if (r.ativo === false || r.ativo === 0) return false;
      if (String(r.status || '').toLowerCase() === 'inativo') return false;
      return (
        r.ativo === true ||
        r.ativo === 1 ||
        String(r.status || '').toLowerCase() === 'ativo' ||
        r.ativo === null ||
        r.ativo === undefined
      );
    };

    const mapearMotorista = (r: any, deptoNome?: string, deptoSigla?: string): Motorista => {
      const deptoJoin = Array.isArray(r.unidades_departamentos)
        ? r.unidades_departamentos[0]
        : r.unidades_departamentos;
      const nomeDepto = deptoNome || deptoJoin?.nome || r.departamento_nome || '';
      const siglaDepto = deptoSigla || deptoJoin?.sigla || r.departamento_sigla || '';

      return {
        id: r.id,
        tenant_id: r.tenant_id,
        departamento_id: r.departamento_id || null,
        nome: r.nome || r.nome_completo || 'Sem Nome',
        cpf: r.cpf || '',
        cnh_numero: r.cnh_numero || r.cnh || '',
        cnh_categoria: r.cnh_categoria || r.categoria_cnh || 'B',
        cnh_validade: r.cnh_validade || '',
        rfid_tag: r.rfid_tag || r.tag_rfid || '',
        telefone: r.telefone || '',
        token_acesso: r.token_acesso || r.token_autenticacao || r.token || tokenComPrefixo,
        status: (r.status || (r.ativo === false || r.ativo === 0 ? 'inativo' : 'ativo')) as any,
        ativo: r.ativo === true ? 1 : (r.ativo ?? 1),
        foto_url: r.foto_url || undefined,
        departamento_nome: nomeDepto,
        departamento_sigla: siglaDepto,
        secretaria_nome: nomeDepto,
        criado_em: r.criado_em || new Date().toISOString()
      };
    };

    if (isSupabaseConfigured && supabase) {
      try {
        const candidatosTexto = Array.from(new Set([t, idSemPrefixo, tokenComPrefixo].filter(Boolean)));
        const filtrosOrCompleto = [
          ...candidatosTexto.map(v => `token_acesso.eq.${v}`),
          ...candidatosTexto.map(v => `token_autenticacao.eq.${v}`),
          ...(idSemPrefixo ? [`id.eq.${idSemPrefixo}`] : []),
          ...(t !== idSemPrefixo ? [`id.eq.${t}`] : [])
        ].join(',');

        let registros: any[] | null = null;

        // 1. Tenta consulta direta com join em unidades_departamentos e todos os campos de token/id
        const resJoin = await supabase
          .from('motoristas')
          .select('*, unidades_departamentos(nome, sigla)')
          .or(filtrosOrCompleto)
          .limit(5);

        if (!resJoin.error && resJoin.data) {
          registros = resJoin.data;
        } else {
          // 2. Fallback resiliente caso coluna token_autenticacao ou FK de join não exista no schema
          const filtrosOrBase = [
            ...candidatosTexto.map(v => `token_acesso.eq.${v}`),
            ...(idSemPrefixo ? [`id.eq.${idSemPrefixo}`] : [])
          ].join(',');

          const resBase = await supabase
            .from('motoristas')
            .select('*')
            .or(filtrosOrBase)
            .limit(5);

          if (!resBase.error && resBase.data) {
            registros = resBase.data;
          } else {
            // 3. Fallback individual por coluna (protege contra cast de tipo em id UUID/bigint)
            const consultas = [
              supabase.from('motoristas').select('*').in('token_acesso', candidatosTexto).limit(5),
              supabase.from('motoristas').select('*').in('token_autenticacao', candidatosTexto).limit(5),
              ...(idSemPrefixo ? [supabase.from('motoristas').select('*').eq('id', idSemPrefixo).limit(5)] : [])
            ];

            for (const q of consultas) {
              const r = await q;
              if (!r.error && r.data && r.data.length > 0) {
                registros = r.data;
                break;
              }
            }
          }
        }

        const encontrado = (registros || []).find(isMotoristaAtivo);
        if (encontrado) {
          let deptoNome: string | undefined;
          let deptoSigla: string | undefined;

          const deptoJoin = Array.isArray(encontrado.unidades_departamentos)
            ? encontrado.unidades_departamentos[0]
            : encontrado.unidades_departamentos;

          if (!deptoJoin && encontrado.departamento_id) {
            try {
              const { data: deptoData } = await supabase
                .from('unidades_departamentos')
                .select('nome, sigla')
                .eq('id', String(encontrado.departamento_id))
                .maybeSingle();
              if (deptoData) {
                deptoNome = deptoData.nome;
                deptoSigla = deptoData.sigla;
              }
            } catch {}
          }

          return mapearMotorista(encontrado, deptoNome, deptoSigla);
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao buscar motorista por token no Supabase, tentando fallback local:', e);
      }
    }

    // Fallback para localDb (offline/falha de rede ou sem retorno no Supabase) com a mesma normalização
    const candidatosSet = new Set([t, idSemPrefixo, tokenComPrefixo].filter(Boolean));
    const localMatch = localDb.getMotoristas().find((m: any) => {
      const bateIdentificador =
        candidatosSet.has(String(m.token_acesso || '').trim()) ||
        candidatosSet.has(String(m.token_autenticacao || '').trim()) ||
        candidatosSet.has(String(m.token || '').trim()) ||
        candidatosSet.has(String(m.id || '').trim());
      return bateIdentificador && isMotoristaAtivo(m);
    });

    if (localMatch) {
      return mapearMotorista(localMatch);
    }

    return localDb.buscarMotoristaPorToken(t) || (idSemPrefixo !== t ? localDb.buscarMotoristaPorToken(idSemPrefixo) : null);
  }

  public async iniciarSessaoViatura(sessao: SessaoViatura): Promise<SessaoViatura> {
    const tenantConsistente = String(sessao.tenant_id || this.getTenantAtivoId() || 'tenant-pmcv');
    sessao.tenant_id = tenantConsistente;

    const d1Action = async () => {
      localDb.iniciarSessaoViatura(sessao);
      return sessao;
    };

    const supabaseAction = async () => {
      if (!isSupabaseConfigured || !supabase) return;
      try {
        const agoraIso = sessao.iniciado_em || new Date().toISOString();
        const sessaoIdStr = String(sessao.id);

        // Fecha eventuais sessões residuais abertas do mesmo veículo com ID diferente para evitar sessões órfãs
        await supabase
          .from('sessoes_viatura')
          .update({
            status_sessao: 'ENCERRADA',
            encerrado_em: agoraIso
          })
          .eq('veiculo_id', String(sessao.veiculo_id))
          .neq('id', sessaoIdStr)
          .in('status_sessao', STATUS_SESSAO_ATIVOS_COMPAT);

        const dadosIniciaisJson = montarDadosFechamentoSessao(sessao as any);
        const payloadSupabase: Record<string, any> = {
          id: sessaoIdStr,
          tenant_id: tenantConsistente,
          veiculo_id: String(sessao.veiculo_id),
          motorista_id: sessao.motorista_id ? String(sessao.motorista_id) : null,
          iniciado_em: agoraIso,
          hodometro_inicial: Number(sessao.hodometro_inicial || sessao.km_inicial || 0),
          status_sessao: 'ATIVA',
          distancia_gps_m: 0,
          distancia_obd_m: 0,
          distancia_final_m: 0,
          distancia_total_km: 0.0,
          tempo_movimento_segundos: 0,
          tempo_parado_segundos: 0,
          qualidade_medicao: sessao.qualidade_medicao || sessao.origem_rastreamento || 'PADRAO_GPS',
          dados_fechamento: dadosIniciaisJson
        };
        const { error } = await supabase.from('sessoes_viatura').upsert([payloadSupabase], { onConflict: 'id' });
        if (error) {
          console.error('[Supabase] Erro ao gravar sessão de viatura:', {
            code: error.code,
            message: error.message,
            details: error.details,
            hint: error.hint
          });
          throw error;
        }
      } catch (err) {
        console.warn('[Supabase] Exceção ao gravar sessão de viatura:', err);
      }
    };

    return await dbRouter.executeWrite(d1Action, supabaseAction);
  }

  public async liberarViaturaForcadaAdmin(veiculoId: string | number, motivo = 'Encerramento administrativo pelo CCO'): Promise<boolean> {
    const d1Action = async () => {
      localDb.finalizarTurno(veiculoId);
      if (this.isConfigured) {
        try {
          const sqlSessao = `
            UPDATE sessoes_viatura 
            SET status = 'finalizado', finalizado_em = datetime('now'), paradas_json = ? 
            WHERE veiculo_id = ? AND (status = 'ativo' OR status = 'em_andamento');
          `;
          const sqlVeiculo = `
            UPDATE veiculos 
            SET motorista_id = NULL, status_operacional = 'disponivel', 
                ultima_ignicao = 0, ultima_velocidade = 0, ultimo_rpm = 0, ultima_atualizacao = datetime('now')
            WHERE id = ?;
          `;
          await this.executeD1Http(sqlSessao, [JSON.stringify({ motivo_encerramento: motivo }), String(veiculoId)]);
          await this.executeD1Http(sqlVeiculo, [String(veiculoId)]);
        } catch (err) {
          console.warn('[SupabaseApiClient] Erro na liberação forçada admin:', err);
        }
      }
    };

    const supabaseAction = async () => {
      try {
        const agoraIso = new Date().toISOString();
        if (isSupabaseConfigured && supabase) {
          // 1. Atualizar veiculos com a coluna confirmada motorista_id
          const { error: erroVeic } = await supabase
            .from('veiculos')
            .update({
              status_operacional: 'disponivel',
              em_viagem: false,
              motorista_id: null,
              ultima_ignicao: 0,
              ultima_velocidade: 0,
              ultimo_rpm: 0,
              atualizado_em: agoraIso,
              ultima_atualizacao: agoraIso
            })
            .eq('id', String(veiculoId));

          if (erroVeic) {
            console.warn('[Supabase] Erro ao liberar veiculo forçado:', erroVeic);
          }

          // 2. Encerrar sessões em andamento na sessoes_viatura (colunas reais)
          const { error: erroSessao } = await supabase
            .from('sessoes_viatura')
            .update({
              status_sessao: 'ENCERRADA',
              encerrado_em: agoraIso,
              dados_fechamento: { motivo_encerramento: motivo }
            })
            .eq('veiculo_id', String(veiculoId))
            .in('status_sessao', STATUS_SESSAO_ATIVOS_COMPAT);

          if (erroSessao) {
            console.warn('[Supabase] Erro ao encerrar sessoes pendentes:', erroSessao);
          }
        }
      } catch (err) {
        console.warn('[Supabase] Exceção na liberação forçada admin:', err);
      }
    };

    try {
      await dbRouter.executeWrite(d1Action, supabaseAction);
    } catch (e) {
      console.warn('[liberarViaturaForcadaAdmin] Erro na execução dual-engine:', e);
    }

    return true;
  }

  public async encerrarSessaoViatura(sessaoId: string | number, dadosFinais: Partial<SessaoViatura>): Promise<SessaoViatura | null> {
    const d1Action = async () => {
      const encerrado = localDb.encerrarSessaoViatura(sessaoId, dadosFinais);
      if (this.isConfigured) {
        try {
          const distKmCalculada = dadosFinais.distancia_final_m !== undefined && dadosFinais.distancia_final_m !== null
            ? Number((Number(dadosFinais.distancia_final_m) / 1000).toFixed(2))
            : (dadosFinais.distancia_km ? Number(dadosFinais.distancia_km) : null);

          const sql = `
            UPDATE sessoes_viatura SET 
              status = 'finalizado',
              finalizado_em = datetime('now'),
              destino_nome = ?,
              destino_lat = ?,
              destino_lng = ?,
              km_final = ?,
              distancia_km = ?,
              duracao_minutos = ?,
              consumo_medio_kml = ?,
              velocidade_maxima = ?,
              tempo_parado_minutos = COALESCE(?, tempo_parado_minutos),
              paradas_json = COALESCE(?, paradas_json),
              temp_motor_max = COALESCE(?, temp_motor_max),
              alerta_superaquecimento = COALESCE(?, alerta_superaquecimento),
              rpm_maximo = COALESCE(?, rpm_maximo),
              tensao_bateria_min = COALESCE(?, tensao_bateria_min),
              trajeto_polilinha = COALESCE(?, trajeto_polilinha),
              distancia_gps_m = COALESCE(?, distancia_gps_m),
              distancia_obd_m = COALESCE(?, distancia_obd_m),
              distancia_final_m = COALESCE(?, distancia_final_m),
              qualidade_medicao = COALESCE(?, qualidade_medicao),
              expurgo_status = COALESCE(?, expurgo_status, 'consolidado')
            WHERE id = ? OR (veiculo_id = ? AND (status = 'ativo' OR status = 'em_andamento'));
          `;
          await this.executeD1Http(sql, [
            dadosFinais.destino_nome || null,
            dadosFinais.destino_lat || null,
            dadosFinais.destino_lng || null,
            dadosFinais.km_final || null,
            distKmCalculada,
            dadosFinais.duracao_minutos || null,
            dadosFinais.consumo_medio_kml || null,
            dadosFinais.velocidade_maxima || null,
            dadosFinais.tempo_parado_minutos ?? null,
            dadosFinais.paradas_json ?? null,
            dadosFinais.temp_motor_max ?? null,
            dadosFinais.alerta_superaquecimento ?? null,
            dadosFinais.rpm_maximo ?? null,
            dadosFinais.tensao_bateria_min ?? null,
            dadosFinais.trajeto_polilinha ?? null,
            dadosFinais.distancia_gps_m !== undefined && dadosFinais.distancia_gps_m !== null ? Math.round(Number(dadosFinais.distancia_gps_m)) : null,
            dadosFinais.distancia_obd_m !== undefined && dadosFinais.distancia_obd_m !== null ? Math.round(Number(dadosFinais.distancia_obd_m)) : null,
            dadosFinais.distancia_final_m !== undefined && dadosFinais.distancia_final_m !== null ? Math.round(Number(dadosFinais.distancia_final_m)) : null,
            dadosFinais.qualidade_medicao || null,
            dadosFinais.expurgo_status ?? 'consolidado',
            sessaoId,
            dadosFinais.veiculo_id ? String(dadosFinais.veiculo_id) : (encerrado?.veiculo_id ? String(encerrado.veiculo_id) : null)
          ]);
        } catch (e) {
          console.warn('[SupabaseApiClient] Falha ao encerrar sessão de viatura no Supabase/Cache:', e);
        }
      }
      return encerrado;
    };

    const supabaseAction = async () => {
      if (!isSupabaseConfigured || !supabase) return;
      const agoraIso = new Date().toISOString();
      const tempoParadoSegundos = dadosFinais.tempo_parado_minutos ? Math.round(Number(dadosFinais.tempo_parado_minutos) * 60) : 0;
      const duracaoTotalSegundos = dadosFinais.duracao_minutos ? Math.round(Number(dadosFinais.duracao_minutos) * 60) : 0;
      const tempoMovimentoSegundos = Math.max(0, duracaoTotalSegundos - tempoParadoSegundos);

      const distKmCalculada = dadosFinais.distancia_final_m !== undefined && dadosFinais.distancia_final_m !== null
        ? Number((Number(dadosFinais.distancia_final_m) / 1000).toFixed(2))
        : (dadosFinais.distancia_km ? Number(dadosFinais.distancia_km) : null);

      const distGpsM = dadosFinais.distancia_gps_m !== undefined && dadosFinais.distancia_gps_m !== null ? Math.round(Number(dadosFinais.distancia_gps_m)) : 0;
      const distObdM = dadosFinais.distancia_obd_m !== undefined && dadosFinais.distancia_obd_m !== null ? Math.round(Number(dadosFinais.distancia_obd_m)) : 0;
      const distFinalM = dadosFinais.distancia_final_m !== undefined && dadosFinais.distancia_final_m !== null
        ? Math.round(Number(dadosFinais.distancia_final_m))
        : (distKmCalculada ? Math.round(distKmCalculada * 1000) : Math.max(distGpsM, distObdM));

      const consumoMedioKml = Number(dadosFinais.consumo_medio_kml || 0);
      const consumoEstimadoLitros = (consumoMedioKml > 0 && distKmCalculada)
        ? Number((distKmCalculada / consumoMedioKml).toFixed(2))
        : null;

      const encerradoEmFinal = dadosFinais.encerrado_em || dadosFinais.finalizado_em || agoraIso;
      const dadosFechamentoJson = montarDadosFechamentoSessao(dadosFinais as any);
      const updatePayload: Record<string, any> = {
        status_sessao: 'ENCERRADA',
        encerrado_em: encerradoEmFinal,
        distancia_total_km: distKmCalculada ?? Number((distFinalM / 1000).toFixed(2)),
        tempo_movimento_segundos: tempoMovimentoSegundos,
        tempo_parado_segundos: tempoParadoSegundos,
        consumo_combustivel_estimado: consumoEstimadoLitros,
        distancia_gps_m: distGpsM,
        distancia_obd_m: distObdM,
        distancia_final_m: distFinalM,
        qualidade_medicao: dadosFinais.qualidade_medicao || 'PADRAO_GPS',
        dados_fechamento: dadosFechamentoJson
      };
      const odoFinalVal = dadosFinais.hodometro_final ?? dadosFinais.km_final;
      if (odoFinalVal !== undefined && odoFinalVal !== null && !isNaN(Number(odoFinalVal))) {
        updatePayload.hodometro_final = Number(odoFinalVal);
      }

      const { error: errEnc } = await supabase.from('sessoes_viatura').update(updatePayload).eq('id', String(sessaoId));
      if (errEnc) {
        console.error('[Supabase] Erro ao encerrar sessoes_viatura:', {
          sessaoId,
          code: errEnc.code,
          message: errEnc.message,
          details: errEnc.details
        });
      }
    };

    return await dbRouter.executeWrite(d1Action, supabaseAction);
  }

  public async getSessaoAtivaMotorista(motoristaId: string | number): Promise<SessaoViatura | null> {
    if (this.isConfigured) {
      try {
        const sql = `SELECT * FROM sessoes_viatura WHERE motorista_id = ? AND (status = 'ativo' OR status = 'em_andamento') ORDER BY iniciado_em DESC LIMIT 1;`;
        const res = await this.executeD1Http<SessaoViatura>(sql, [motoristaId]);
        if (res.success && res.results && res.results.length > 0) {
          return res.results[0];
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao buscar sessão ativa no Supabase/Cache:', e);
      }
    }
    return localDb.getSessaoAtivaMotorista(motoristaId);
  }

  public async getSessaoAtivaVeiculo(veiculoId: string | number): Promise<SessaoViatura | null> {
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from('sessoes_viatura')
          .select('*, motoristas:motorista_id(nome, cpf, foto_url, telefone)')
          .eq('veiculo_id', String(veiculoId))
          .in('status_sessao', STATUS_SESSAO_ATIVOS_COMPAT)
          .order('iniciado_em', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!error && data) {
          const motNome = (data as any)?.motoristas?.nome || (data as any)?.motorista_nome || null;
          return {
            ...data,
            motorista_nome: motNome
          } as SessaoViatura;
        }
      } catch (e) {
        console.warn('[Supabase] Falha ao consultar sessão ativa da viatura:', e);
      }
    }

    if (this.isConfigured) {
      try {
        const sql = `
          SELECT s.*, m.nome AS motorista_nome 
          FROM sessoes_viatura s
          LEFT JOIN motoristas m ON m.id = s.motorista_id
          WHERE s.veiculo_id = ? AND (s.status = 'ativo' OR s.status = 'em_andamento') 
          ORDER BY s.iniciado_em DESC LIMIT 1;
        `;
        const res = await this.executeD1Http<SessaoViatura>(sql, [veiculoId]);
        if (res.success && res.results && res.results.length > 0) {
          return res.results[0];
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao buscar sessão ativa da viatura no Supabase/Cache:', e);
      }
    }
    const sessaoLocal = localDb.getSessaoAtivaVeiculo(veiculoId);
    if (sessaoLocal && sessaoLocal.motorista_id) {
      const mot = localDb.getMotoristas().find(m => String(m.id) === String(sessaoLocal.motorista_id));
      if (mot) {
        return {
          ...sessaoLocal,
          motorista_nome: sessaoLocal.motorista_nome || mot.nome,
          motoristas: {
            nome: mot.nome,
            cpf: mot.cpf,
            foto_url: mot.foto_url,
            telefone: mot.telefone
          }
        };
      }
    }
    return sessaoLocal;
  }

  public async getSessoesViatura(veiculoId?: string | number, motoristaId?: string | number): Promise<SessaoViatura[]> {
    if (this.isConfigured) {
      try {
        let sql = 'SELECT * FROM sessoes_viatura WHERE 1=1';
        const params: any[] = [];
        if (veiculoId) {
          sql += ' AND veiculo_id = ?';
          params.push(veiculoId);
        }
        if (motoristaId) {
          sql += ' AND motorista_id = ?';
          params.push(motoristaId);
        }
        sql += ' ORDER BY iniciado_em DESC LIMIT 50;';
        const res = await this.executeD1Http<SessaoViatura>(sql, params);
        if (res.success && res.results) {
          return res.results;
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao buscar sessões no Supabase/Cache:', e);
      }
    }
    return localDb.getSessoesViatura(veiculoId, motoristaId);
  }

  /**
   * Relatório consolidado de sessões: junta sessoes_viatura, veiculos, motoristas,
   * unidades_departamentos e tenants em uma única chamada (fotos, órgãos e métricas).
   */
  public async getRelatorioSessoes(
    veiculoId?: string | number, 
    tenantId?: string | number, 
    limite: number = 100,
    motoristaId?: string | number,
    dataInicio?: string,
    dataFim?: string
  ): Promise<RelatorioSessao[]> {
    if (this.isConfigured) {
      try {
        let sql = `
          SELECT
            s.*,
            m.nome AS motorista_nome,
            m.cpf AS motorista_cpf,
            m.cnh_numero AS motorista_cnh,
            m.foto_url AS motorista_foto_url,
            dm.nome AS motorista_departamento_nome,
            v.placa AS veiculo_placa,
            v.marca AS veiculo_marca,
            v.modelo AS veiculo_modelo,
            v.ano AS veiculo_ano,
            v.chassi AS veiculo_chassi,
            v.foto_url AS veiculo_foto_url,
            v.fonte_dado AS veiculo_fonte,
            dv.nome AS veiculo_departamento_nome,
            t.nome_fantasia AS tenant_nome,
            t.razao_social AS tenant_razao_social,
            t.logo_url AS tenant_logo_url
          FROM sessoes_viatura s
          LEFT JOIN veiculos v ON v.id = s.veiculo_id
          LEFT JOIN motoristas m ON m.id = s.motorista_id
          LEFT JOIN unidades_departamentos dm ON dm.id = m.departamento_id
          LEFT JOIN unidades_departamentos dv ON dv.id = v.departamento_id
          LEFT JOIN tenants t ON t.id = s.tenant_id
          WHERE 1=1
        `;
        const params: any[] = [];
        if (veiculoId && veiculoId !== 'todos') {
          sql += ' AND s.veiculo_id = ?';
          params.push(String(veiculoId));
        }
        if (motoristaId && motoristaId !== 'todos') {
          sql += ' AND s.motorista_id = ?';
          params.push(String(motoristaId));
        }
        if (tenantId) {
          sql += ' AND s.tenant_id = ?';
          params.push(String(tenantId));
        }
        if (dataInicio && dataFim) {
          sql += ' AND (substr(s.iniciado_em, 1, 10) >= ? AND substr(s.iniciado_em, 1, 10) <= ?)';
          params.push(dataInicio, dataFim);
        } else if (dataInicio) {
          sql += ' AND substr(s.iniciado_em, 1, 10) = ?';
          params.push(dataInicio);
        }
        sql += ' ORDER BY s.iniciado_em DESC LIMIT ?;';
        params.push(limite);
        const res = await this.executeD1Http<any>(sql, params);
        if (res.success && res.results) {
          return res.results.map((r: any) => ({
            ...r,
            tenant_nome: r.tenant_nome || r.tenant_razao_social || null
          })) as RelatorioSessao[];
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao buscar relatório de sessões no Supabase/Cache:', e);
      }
    }
    return localDb.getSessoesViatura(veiculoId && veiculoId !== 'todos' ? veiculoId : undefined, motoristaId && motoristaId !== 'todos' ? motoristaId : undefined).slice(0, limite) as RelatorioSessao[];
  }

  public async getSessoesAtivas(tenantId?: string | number): Promise<SessaoViatura[]> {
    const tid = tenantId || this.getTenantAtivoId();

    if (isSupabaseConfigured && supabase) {
      try {
        let query = supabase
          .from('sessoes_viatura')
          .select('*, motoristas:motorista_id(nome, cpf, foto_url, telefone)')
          .in('status_sessao', STATUS_SESSAO_ATIVOS_COMPAT)
          .order('iniciado_em', { ascending: false });

        if (tid) {
          query = query.eq('tenant_id', String(tid));
        }

        const { data, error } = await query;
        if (!error && data && data.length > 0) {
          return data.map((d: any) => ({
            ...d,
            motorista_nome: d?.motoristas?.nome || d?.motorista_nome || null
          })) as SessaoViatura[];
        }
      } catch (e) {
        console.warn('[Supabase] Falha ao consultar sessões ativas com relacionamento motoristas:', e);
      }
    }

    if (this.isConfigured) {
      try {
        const sql = tid 
          ? `SELECT s.*, m.nome AS motorista_nome FROM sessoes_viatura s LEFT JOIN motoristas m ON m.id = s.motorista_id WHERE (s.status = 'ativo' OR s.status = 'em_andamento') AND s.tenant_id = ? ORDER BY s.iniciado_em DESC;`
          : `SELECT s.*, m.nome AS motorista_nome FROM sessoes_viatura s LEFT JOIN motoristas m ON m.id = s.motorista_id WHERE (s.status = 'ativo' OR s.status = 'em_andamento') ORDER BY s.iniciado_em DESC;`;
        const params = tid ? [tid] : [];
        const res = await this.executeD1Http<SessaoViatura>(sql, params);
        if (res.success && res.results) {
          return res.results;
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao buscar sessões ativas no Supabase/Cache:', e);
      }
    }
    const locais = localDb.getSessoesViatura().filter(s => (s.status === 'ativo' || (s as any).status_sessao === 'em_andamento') && (!tid || String(s.tenant_id) === String(tid)));
    const todosMots = localDb.getMotoristas();
    return locais.map(s => {
      const mot = todosMots.find(m => String(m.id) === String(s.motorista_id));
      return {
        ...s,
        motorista_nome: s.motorista_nome || mot?.nome || null,
        motoristas: mot ? { nome: mot.nome, cpf: mot.cpf, foto_url: mot.foto_url, telefone: mot.telefone } : null
      };
    });
  }

  public async atualizarLocalizacaoVeiculo(
    veiculoId: string | number,
    latitude: number,
    longitude: number,
    velocidade = 0,
    rumo = 0
  ): Promise<boolean> {
    if (this.isConfigured) {
      const d1Action = async () => {
        try {
          const sql = `
            UPDATE veiculos
            SET ultima_latitude = ?, ultima_longitude = ?, ultima_velocidade = ?, ultimo_rumo = ?,
                ultima_ignicao = 1,
                ultima_atualizacao = datetime('now'),
                sincronizado_em = datetime('now')
            WHERE id = ?;
          `;
          await this.executeD1Http(sql, [latitude, longitude, velocidade, rumo, veiculoId]);
          return true;
        } catch (e) {
          console.warn('[SupabaseApiClient] Falha ao atualizar localização do veículo no Supabase/Cache:', e);
          return false;
        }
      };

      const supabaseAction = async () => {
        if (!isSupabaseConfigured || !supabase) return;
        const { error } = await supabase.from('veiculos').update({
          ultima_latitude: Number(latitude),
          ultima_longitude: Number(longitude),
          ultima_velocidade: Number(velocidade),
          ultimo_rumo: Number(rumo),
          ultima_ignicao: 1,
          ultima_atualizacao: new Date().toISOString(),
          atualizado_em: new Date().toISOString()
        }).eq('id', String(veiculoId));
        if (error) {
          console.warn('[Supabase] Falha ao atualizar localização do veículo:', error);
        }
      };

      await dbRouter.executeWrite(d1Action, supabaseAction);
    }
    localDb.atualizarLocalizacaoVeiculo(veiculoId, latitude, longitude, velocidade, rumo);
    return true;
  }

  public async editarMotorista(id: string | number, dados: Partial<Motorista>): Promise<boolean> {
    if (this.isConfigured) {
      const nome = (dados.nome || '').trim();
      const cpf = (dados.cpf || '').trim();
      const cnhNumero = (dados.cnh_numero || '').trim();
      const cnhCategoria = dados.cnh_categoria || 'B';
      const cnhValidade = dados.cnh_validade || '';
      const rfidTag = (dados.rfid_tag || '').trim();
      const telefone = (dados.telefone || '').trim();
      const departamentoId = dados.departamento_id || null;

      const d1Action = async () => {
        const sql = `
          UPDATE motoristas SET 
            nome = ?, nome_completo = ?, cpf = ?, cnh_numero = ?, cnh = ?,
            cnh_categoria = ?, categoria_cnh = ?, cnh_validade = ?, rfid_tag = ?,
            tag_rfid = ?, telefone = ?, departamento_id = ?,
            foto_url = CASE WHEN ? = 1 THEN ? ELSE foto_url END
          WHERE id = ?;
        `;
        const res = await this.executeD1Http(sql, [
          nome, nome, cpf, cnhNumero, cnhNumero, cnhCategoria, cnhCategoria,
          cnhValidade, rfidTag, rfidTag, telefone, departamentoId,
          dados.foto_url !== undefined ? 1 : 0,
          dados.foto_url || null,
          id
        ]);
        if (!res.success) {
          throw new Error(`Supabase / Cache Local: ${res.error}`);
        }
        return true;
      };

      const supabaseAction = async () => {
        if (!isSupabaseConfigured || !supabase) return;
        const updateSb: Record<string, any> = {};
        if (dados.nome !== undefined) {
          updateSb.nome = nome;
          updateSb.nome_completo = nome;
        }
        if (dados.cpf !== undefined) updateSb.cpf = cpf;
        if (dados.cnh_numero !== undefined || dados.cnh !== undefined) {
          updateSb.cnh_numero = cnhNumero;
          updateSb.cnh = cnhNumero;
        }
        if (dados.cnh_categoria !== undefined) updateSb.cnh_categoria = cnhCategoria;
        if (dados.cnh_validade !== undefined) updateSb.cnh_validade = cnhValidade;
        if (dados.rfid_tag !== undefined || dados.tag_rfid !== undefined) {
          updateSb.rfid_tag = rfidTag;
          updateSb.tag_rfid = rfidTag;
        }
        if (dados.telefone !== undefined) updateSb.telefone = telefone;
        if (dados.departamento_id !== undefined) updateSb.departamento_id = departamentoId ? String(departamentoId) : null;
        if (dados.foto_url !== undefined) updateSb.foto_url = dados.foto_url || null;
        if (dados.status !== undefined) updateSb.status = dados.status;
        if (dados.ativo !== undefined) updateSb.ativo = dados.ativo;

        const { error } = await supabase.from('motoristas').update(updateSb).eq('id', String(id));
        if (error) {
          console.warn('[Supabase] Falha ao editar motorista:', error);
        }
      };

      await dbRouter.executeWrite(d1Action, supabaseAction);
    }
    localDb.editarMotorista(id, dados);
    return true;
  }

  public async excluirMotorista(id: string | number): Promise<boolean> {
    // 1. Supabase Principal
    if (isSupabaseConfigured && supabase) {
      try {
        const { error: sbError } = await supabase
          .from('motoristas')
          .delete()
          .eq('id', String(id));
        if (sbError) {
          console.warn('[SupabaseApiClient] Aviso ao excluir motorista do Supabase:', sbError);
        }
      } catch (err) {
        console.warn('[SupabaseApiClient] Erro de rede ao excluir motorista do Supabase:', err);
      }
    }

    // 2. Supabase (se configurado, sem quebrar em caso de falha de credenciais)
    if (this.isConfigured) {
      try {
        const sql = `DELETE FROM motoristas WHERE id = ?;`;
        await this.executeD1Http(sql, [id]);
      } catch (d1Err) {
        console.warn('[SupabaseApiClient] Falha não-bloqueante no Supabase/Cache para exclusão de motorista:', d1Err);
      }
    }

    // 3. Cache Local
    localDb.excluirMotorista(id);
    return true;
  }

  public async gerarHashSenha(senha: string): Promise<string> {
    try {
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        const encoder = new TextEncoder();
        const data = encoder.encode(senha);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) {
      console.warn('[SupabaseApiClient] Falha ao computar SHA-256:', e);
    }
    return senha;
  }

  public async getUsuarios(tenantId?: string | number): Promise<Usuario[]> {
    const tid = tenantId || this.getTenantAtivoId();
    if (!tid) return [];

    if (this.isConfigured) {
      try {
        const sql = `
          SELECT u.id, u.tenant_id, u.departamento_id, u.nome, u.email, u.perfil, u.ativo, u.criado_em, p.nome_perfil, d.nome AS secretaria_nome
          FROM usuarios u
          LEFT JOIN perfis_acesso p ON u.perfil = p.id OR u.perfil = p.nome_perfil
          LEFT JOIN unidades_departamentos d ON u.departamento_id = d.id
          WHERE u.tenant_id = ? AND u.perfil != 'superadmin'
          ORDER BY u.nome ASC;
        `;
        const res = await this.executeD1Http<any>(sql, [tid]);
        if (res.success && res.results) {
          const usrs: Usuario[] = res.results.map((r: any) => ({
            id: r.id,
            tenant_id: r.tenant_id || tid,
            perfil_id: r.perfil || 'perfil-master-01',
            perfil: r.perfil || r.nome_perfil || 'Operador CCO',
            nome_perfil: r.nome_perfil || r.perfil || 'Operador CCO',
            departamento_id: r.departamento_id || null,
            secretaria_nome: r.secretaria_nome || null,
            nome: r.nome || 'Usuário',
            email: r.email,
            cargo: r.nome_perfil || r.perfil || 'Operador',
            telefone: r.telefone || '',
            status: Number(r.ativo) === 1 ? 'ativo' : 'inativo',
            ativo: Number(r.ativo) === 1 ? 1 : 0,
            criado_em: r.criado_em || new Date().toISOString()
          }));
          return usrs;
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao buscar usuarios no Supabase/Cache:', e);
      }
    }
    return localDb.getUsuarios(tid);
  }

  public async salvarUsuario(usuarioData: {
    id?: string | number;
    tenant_id?: string | number;
    departamento_id?: string | number | null;
    nome: string;
    email: string;
    senha?: string;
    senha_hash?: string;
    perfil: string;
    ativo?: number;
    cargo?: string;
    telefone?: string;
  }): Promise<Usuario> {
    const tid = usuarioData.tenant_id || this.getTenantAtivoId();
    if (!tid) {
      throw new Error('Falha de isolamento multi-tenant: tenant_id é obrigatório para cadastrar usuário.');
    }
    const id = usuarioData.id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `usr-${Date.now()}`);
    const nome = (usuarioData.nome || '').trim();
    const email = (usuarioData.email || '').trim().toLowerCase();
    const departamentoId = usuarioData.departamento_id || null;
    const perfil = usuarioData.perfil || 'Operador CCO';
    const ativo = usuarioData.ativo !== undefined ? usuarioData.ativo : 1;
    
    // Hash SHA-256 seguro da senha inicial
    const senhaInicial = usuarioData.senha || usuarioData.senha_hash || '123456';
    const senhaHash = await this.gerarHashSenha(senhaInicial);

    if (this.isConfigured) {
      const sql = `
        INSERT INTO usuarios (id, tenant_id, departamento_id, nome, email, senha_hash, perfil, ativo, criado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'));
      `;
      const res = await this.executeD1Http(sql, [
        id,
        tid,
        departamentoId,
        nome,
        email,
        senhaHash,
        perfil,
        ativo
      ]);
      if (!res.success) {
        throw new Error(`Supabase / Cache Local: ${res.error}`);
      }
    }

    const novo = localDb.salvarUsuario({
      id,
      tenant_id: tid,
      departamento_id: departamentoId,
      nome,
      email,
      perfil,
      perfil_id: perfil,
      ativo,
      status: ativo === 1 ? 'ativo' : 'inativo',
      senha_hash: senhaHash
    });
    return novo;
  }

  public async editarUsuario(id: string | number, dados: {
    nome?: string;
    email?: string;
    perfil?: string;
    departamento_id?: string | number | null;
    ativo?: number;
    senha?: string;
  }): Promise<boolean> {
    const nome = dados.nome?.trim();
    const email = dados.email?.trim().toLowerCase();
    const departamentoId = dados.departamento_id !== undefined ? dados.departamento_id : null;
    const perfil = dados.perfil;
    const ativo = dados.ativo !== undefined ? dados.ativo : 1;

    let senhaHash: string | undefined = undefined;
    if (dados.senha && dados.senha.trim().length > 0) {
      senhaHash = await this.gerarHashSenha(dados.senha.trim());
    }

    if (this.isConfigured) {
      let sql: string;
      let params: any[];

      if (senhaHash) {
        sql = `
          UPDATE usuarios SET 
            nome = ?, email = ?, perfil = ?, departamento_id = ?, ativo = ?, senha_hash = ?
          WHERE id = ?;
        `;
        params = [nome, email, perfil, departamentoId, ativo, senhaHash, id];
      } else {
        sql = `
          UPDATE usuarios SET 
            nome = ?, email = ?, perfil = ?, departamento_id = ?, ativo = ?
          WHERE id = ?;
        `;
        params = [nome, email, perfil, departamentoId, ativo, id];
      }

      const res = await this.executeD1Http(sql, params);
      if (!res.success) {
        throw new Error(`Supabase / Cache Local: ${res.error}`);
      }
    }

    localDb.editarUsuario(id, {
      ...(nome ? { nome } : {}),
      ...(email ? { email } : {}),
      ...(perfil ? { perfil, perfil_id: perfil } : {}),
      departamento_id: departamentoId,
      ativo,
      status: ativo === 1 ? 'ativo' : 'inativo',
      ...(senhaHash ? { senha_hash: senhaHash } : {})
    });
    return true;
  }

  public async excluirUsuario(id: string | number): Promise<boolean> {
    if (this.isConfigured) {
      const sql = `DELETE FROM usuarios WHERE id = ?;`;
      const res = await this.executeD1Http(sql, [id]);
      if (!res.success) {
        throw new Error(`Supabase / Cache Local: ${res.error}`);
      }
    }
    localDb.excluirUsuario(id);
    return true;
  }

  public async criarTenant(dados: { 
    nome: string; 
    razao_social?: string;
    nome_fantasia?: string;
    cnpj?: string; 
    cnpj_cpf?: string;
    email_contato?: string;
    telefone?: string;
    plano?: string;
    tipo_conta: TipoContaTenant; 
    limite_veiculos: number; 
    tempo_min_parada_min?: number;
    raio_parada_metros?: number;
    velocidade_parado_kmh?: number;
    usuario_gestor?: { nome: string; email: string; cargo?: string } 
  }): Promise<Tenant> {
    console.log('[Tenant] Criando tenant:', dados);

    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `tenant-${Date.now()}`;
    const razaoSocial = dados.razao_social || dados.nome || 'Entidade';
    const nomeFantasia = dados.nome_fantasia || dados.nome || razaoSocial;
    const cnpjCpf = dados.cnpj_cpf || dados.cnpj || '';
    const emailContato = dados.email_contato || dados.usuario_gestor?.email || `contato@${((dados.nome || nomeFantasia || 'empresa') + '').toLowerCase().replace(/[^a-z0-9]/g, '')}.com.br`;
    const telefone = dados.telefone || '(11) 3244-0000';
    const plano = dados.plano || (dados.tipo_conta === 'governo' ? 'Governo CCO' : dados.tipo_conta === 'empresa' ? 'Corporativo' : 'Individual');
    const limiteVeiculos = Number(dados.limite_veiculos) || 20;
    const tipoConta = dados.tipo_conta;
    const tempoMinParadaMin = Math.max(1, Number(dados.tempo_min_parada_min || 3));
    const raioParadaMetros = Math.max(5, Number(dados.raio_parada_metros || 25));
    const velocidadeParadoKmh = Math.max(0.5, Number(dados.velocidade_parado_kmh || 2.0));

    // Gravação nativa e prioritária no Supabase
    if (isSupabaseConfigured && supabase) {
      try {
        const { error: insError } = await supabase.from('tenants').insert({
          id,
          nome_oficial: razaoSocial,
          nome_fantasia: nomeFantasia,
          cnpj_cpf: cnpjCpf,
          tipo_conta: tipoConta,
          limite_veiculos: limiteVeiculos,
          status_conta: 'ativo',
          email_contato: emailContato,
          telefone_contato: telefone,
          tempo_min_parada: tempoMinParadaMin,
          raio_parada: raioParadaMetros,
          vel_corte: velocidadeParadoKmh
        });
        if (insError) {
          console.warn('[Supabase Native] Aviso ao inserir tenant no Supabase:', insError);
        }
      } catch (errSupabase) {
        console.warn('[Supabase Native] Falha na gravação do tenant no Supabase:', errSupabase);
      }
    }

    if (this.isConfigured) {
      try {
        const sql = `
          INSERT INTO tenants (
            id, razao_social, nome_fantasia, cnpj_cpf, email_contato, telefone, plano, limite_veiculos, status, criado_em, atualizado_em, tipo_conta, tempo_min_parada_min, raio_parada_metros, velocidade_parado_kmh
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ativo', datetime('now'), datetime('now'), ?, ?, ?, ?);
        `;
        const params = [
          id,
          razaoSocial,
          nomeFantasia,
          cnpjCpf,
          emailContato,
          telefone,
          plano,
          limiteVeiculos,
          tipoConta,
          tempoMinParadaMin,
          raioParadaMetros,
          velocidadeParadoKmh
        ];
        await this.executeD1Http(sql, params).catch(() => {});
      } catch (e) {}
    }

    const novoTenant: Tenant = {
      id,
      nome: nomeFantasia,
      razao_social: razaoSocial,
      nome_fantasia: nomeFantasia,
      cnpj: cnpjCpf,
      cnpj_cpf: cnpjCpf,
      email_contato: emailContato,
      telefone: telefone,
      plano: plano,
      slug: ((nomeFantasia || 'tenant') + '').toLowerCase().replace(/[^a-z0-9]/g, '-'),
      tipo_conta: tipoConta,
      limite_veiculos: limiteVeiculos,
      tempo_min_parada_min: tempoMinParadaMin,
      raio_parada_metros: raioParadaMetros,
      velocidade_parado_kmh: velocidadeParadoKmh,
      status: 'ativo',
      criado_em: new Date().toISOString()
    };

    localDb.adicionarTenant(novoTenant);
    return novoTenant;
  }

  public async editarTenant(id: string | number, dados: {
    razao_social: string;
    nome_fantasia: string;
    cnpj_cpf: string;
    email_contato: string;
    telefone: string;
    tipo_conta: TipoContaTenant;
    plano: string;
    limite_veiculos: number;
    tempo_min_parada_min?: number;
    raio_parada_metros?: number;
    velocidade_parado_kmh?: number;
    status: StatusEntidade;
  }): Promise<Tenant> {
    console.log('[Tenant] Atualizando tenant:', id, dados);

    const tempoMinParadaMin = Math.max(1, Number(dados.tempo_min_parada_min || 3));
    const raioParadaMetros = Math.max(5, Number(dados.raio_parada_metros || 25));
    const velocidadeParadoKmh = Math.max(0.5, Number(dados.velocidade_parado_kmh || 2.0));

    // Atualização no Supabase nativo
    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.from('tenants').update({
          nome_oficial: dados.razao_social,
          nome_fantasia: dados.nome_fantasia,
          cnpj_cpf: dados.cnpj_cpf,
          tipo_conta: dados.tipo_conta,
          limite_veiculos: Number(dados.limite_veiculos) || 20,
          status_conta: dados.status,
          email_contato: dados.email_contato,
          telefone_contato: dados.telefone,
          tempo_min_parada: tempoMinParadaMin,
          raio_parada: raioParadaMetros,
          vel_corte: velocidadeParadoKmh,
          atualizado_em: new Date().toISOString()
        }).eq('id', String(id));
      } catch (errSupabase) {
        console.warn('[Supabase Native] Falha ao atualizar tenant no Supabase:', errSupabase);
      }
    }

    if (this.isConfigured) {
      try {
        const sql = `
          UPDATE tenants SET 
            razao_social = ?,
            nome_fantasia = ?,
            cnpj_cpf = ?,
            email_contato = ?,
            telefone = ?,
            tipo_conta = ?,
            plano = ?,
            limite_veiculos = ?,
            tempo_min_parada_min = ?,
            raio_parada_metros = ?,
            velocidade_parado_kmh = ?,
            status = ?,
            atualizado_em = datetime('now')
          WHERE id = ?;
        `;
        const params = [
          dados.razao_social,
          dados.nome_fantasia,
          dados.cnpj_cpf,
          dados.email_contato,
          dados.telefone,
          dados.tipo_conta,
          dados.plano,
          Number(dados.limite_veiculos) || 20,
          tempoMinParadaMin,
          raioParadaMetros,
          velocidadeParadoKmh,
          dados.status,
          id
        ];
        await this.executeD1Http(sql, params).catch(() => {});
      } catch (e) {}
    }

    const atualizado = localDb.editarTenant(id, {
      razao_social: dados.razao_social,
      nome_fantasia: dados.nome_fantasia,
      nome: dados.nome_fantasia || dados.razao_social,
      cnpj: dados.cnpj_cpf,
      cnpj_cpf: dados.cnpj_cpf,
      email_contato: dados.email_contato,
      telefone: dados.telefone,
      tipo_conta: dados.tipo_conta,
      plano: dados.plano,
      limite_veiculos: Number(dados.limite_veiculos) || 20,
      tempo_min_parada_min: tempoMinParadaMin,
      raio_parada_metros: raioParadaMetros,
      velocidade_parado_kmh: velocidadeParadoKmh,
      status: dados.status
    });

    return atualizado || {
      id,
      nome: dados.nome_fantasia,
      razao_social: dados.razao_social,
      nome_fantasia: dados.nome_fantasia,
      cnpj: dados.cnpj_cpf,
      cnpj_cpf: dados.cnpj_cpf,
      email_contato: dados.email_contato,
      telefone: dados.telefone,
      tipo_conta: dados.tipo_conta,
      plano: dados.plano,
      limite_veiculos: Number(dados.limite_veiculos) || 20,
      tempo_min_parada_min: tempoMinParadaMin,
      raio_parada_metros: raioParadaMetros,
      velocidade_parado_kmh: velocidadeParadoKmh,
      status: dados.status,
      slug: (dados.nome_fantasia || dados.razao_social).toLowerCase().replace(/[^a-z0-9]/g, '-'),
      criado_em: new Date().toISOString()
    };
  }

  public async excluirTenant(id: string | number): Promise<boolean> {
    console.log('[Tenant] Excluindo tenant:', id);

    if (String(id) === 'tenant-matriz-global' || String(id) === 'tenant-master') {
      throw new Error('Operação bloqueada: não é permitido excluir o tenant matriz do Super Administrador.');
    }

    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.from('tenants').delete().eq('id', String(id));
      } catch (errSupabase) {
        console.warn('[Supabase Native] Falha ao excluir tenant no Supabase:', errSupabase);
      }
    }

    if (this.isConfigured) {
      try {
        const sql = 'DELETE FROM tenants WHERE id = ?;';
        await this.executeD1Http(sql, [id]).catch(() => {});
      } catch (e) {}
    }

    localDb.excluirTenant(id);
    return true;
  }

  public async getDispositivos(tenantId?: string | number): Promise<DispositivoRastreador[]> {
    const tid = tenantId || this.getTenantAtivoId();
    const isGlobal = !tid || tid === 'all' || tid === 'todos';

    // 1. SUPABASE (NATIVO EXCLUSIVO)
    if (isSupabaseConfigured && supabase) {
      try {
        let queryDisp = supabase.from('dispositivos_rastreador').select('*');
        if (!isGlobal) {
          queryDisp = queryDisp.eq('tenant_id', String(tid));
        }
        const { data: dbDisps, error: errDisps } = await queryDisp;
        if (errDisps) {
          console.warn('[Supabase] Falha ao consultar dispositivos_rastreador:', errDisps);
        }

        let queryVeics = supabase.from('veiculos').select('id, placa, modelo, marca, tenant_id, modalidade_rastreamento, dispositivo_id, ultima_atualizacao');
        if (!isGlobal) {
          queryVeics = queryVeics.eq('tenant_id', String(tid));
        }
        const { data: dbVeics, error: errVeics } = await queryVeics;
        if (errVeics) {
          console.warn('[Supabase] Falha ao consultar veiculos vinculados:', errVeics);
        }

        const mapaVeics = new Map<string, any>();
        if (dbVeics) {
          for (const v of dbVeics) {
            mapaVeics.set(String(v.id), v);
          }
        }

        const dispsBrutos: Array<DispositivoRastreador & { _criadoEmMs?: number }> = (dbDisps || []).map((r: any) => {
          const v = r.veiculo_id ? mapaVeics.get(String(r.veiculo_id)) : undefined;
          const tipoHardwareUpper = String(r.tipo_hardware || '').toUpperCase();
          const tipoFonte: 'obd2' | 'obd_bluetooth' | 'celular' = 
            tipoHardwareUpper.includes('BLUETOOTH') ? 'obd_bluetooth' :
            (r.id === 'celular' || tipoHardwareUpper.includes('CELULAR')) ? 'celular' : 'obd2';

          const hwNormalizado = normalizarIdentificadorHardwareApi(r.identificador_hardware || r.imei);
          const imeiCalculado = hwNormalizado || (
            String(r.id).startsWith('disp-obd-') ? `OBD-${String(r.id).replace('disp-obd-', '').slice(-6).toUpperCase()}` :
            String(r.id).startsWith('disp-') ? `DISP-${String(r.id).replace('disp-', '').slice(-6).toUpperCase()}` :
            (v?.placa ? `OBD-${String(v.placa).toUpperCase()}` : String(r.id).toUpperCase())
          );

          const modeloCalculado = r.modelo_hardware || (
            tipoFonte === 'obd_bluetooth' ? 'OBD2 Bluetooth (ELM327)' :
            tipoFonte === 'celular' ? 'Smartphone GPS / Telemetria' :
            'Teltonika FMB920 4G'
          );

          const operadoraCalculada = r.operadora || (
            tipoFonte === 'obd_bluetooth' ? 'Bluetooth BLE' :
            tipoFonte === 'celular' ? 'Rede Móvel / WiFi' :
            'Vivo M2M 4G LTE'
          );

          const macDetectado = normalizarMacObdApi(hwNormalizado || r.mac_bluetooth) || null;

          return {
            id: r.id,
            tenant_id: r.tenant_id,
            veiculo_id: r.veiculo_id || (v ? v.id : undefined),
            identificador_hardware: hwNormalizado,
            mac_bluetooth: macDetectado,
            imei: imeiCalculado,
            modelo_hardware: modeloCalculado,
            numero_chip_sim: r.numero_chip_sim || (tipoFonte === 'obd_bluetooth' ? 'BLE Virtual' : tipoFonte === 'celular' ? 'SIM do Aparelho' : '+5511999990000'),
            operadora: operadoraCalculada,
            protocolo: (r.protocolo || (tipoFonte === 'obd_bluetooth' ? 'pwa_gps' : 'gt06')) as any,
            porta_servidor: Number(r.porta_servidor) || (tipoFonte === 'obd_bluetooth' ? 5027 : 5023),
            status_conexao: (r.status_conexao || 'online') as any,
            ultima_comunicacao: r.ultima_comunicacao || v?.ultima_atualizacao || 'Ativo',
            tipo_fonte: tipoFonte,
            veiculo_placa: v?.placa,
            veiculo_modelo: v ? `${v.marca || ''} ${v.modelo || ''}`.trim() : undefined,
            _criadoEmMs: Date.parse(String(r.criado_em || '')) || 0
          };
        });

        // 2. Auto-descoberta segura: somente para veículos que realmente não possuem NENHUM dispositivo no banco
        // Evita criar registros PWA/OBD duplicados para viaturas que já possuem hardware cadastrado.
        if (dbVeics && dbVeics.length > 0) {
          const idsDispositivosExistentes = new Set(dispsBrutos.map(d => String(d.id)));
          const idsVeiculosVinculados = new Set(dispsBrutos.map(d => String(d.veiculo_id)).filter(Boolean));

          for (const v of dbVeics) {
            const vMod = String(v.modalidade_rastreamento || '').toLowerCase();
            const jaTemDisp = idsVeiculosVinculados.has(String(v.id)) || (v.dispositivo_id && idsDispositivosExistentes.has(String(v.dispositivo_id)));

            if (!jaTemDisp && (vMod.includes('obd') || vMod.includes('celular'))) {
              const tipoFonteAuto: 'obd2' | 'obd_bluetooth' | 'celular' = 
                vMod.includes('bluetooth') ? 'obd_bluetooth' :
                vMod.includes('celular') ? 'celular' : 'obd2';

              const dispId = v.dispositivo_id && String(v.dispositivo_id) !== 'celular'
                ? String(v.dispositivo_id)
                : (tipoFonteAuto === 'celular' ? `celular-${v.id}` : `disp-obd-${v.id}`);
              const dispImei = `OBD-${String(v.placa || v.id).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase()}`;
              const dispModelo = tipoFonteAuto === 'obd_bluetooth' ? 'OBD2 Bluetooth (ELM327)' : tipoFonteAuto === 'celular' ? 'Smartphone GPS / Telemetria' : 'Rastreador OBD2 4G';
              const dispOperadora = tipoFonteAuto === 'obd_bluetooth' ? 'Bluetooth BLE' : tipoFonteAuto === 'celular' ? 'Rede Móvel / WiFi' : 'Vivo M2M 4G LTE';
              const dispProtocolo = tipoFonteAuto === 'obd_bluetooth' || tipoFonteAuto === 'celular' ? 'pwa_gps' : 'gt06';

              // Persiste via upsert estrito em background sem jamais duplicar dispositivos existentes
              this.upsertDispositivoRastreadorEstrito({
                idSugerido: dispId,
                tenantId: String(v.tenant_id),
                veiculoId: String(v.id),
                tipoHardware:
                  tipoFonteAuto === 'obd_bluetooth'
                    ? 'OBD2_BLUETOOTH'
                    : tipoFonteAuto === 'celular'
                    ? 'CELULAR_GPS'
                    : 'OBD2_4G',
                identificadorHardware: dispImei,
                protocolo: dispProtocolo,
                statusConexao: 'online',
                ultimaComunicacao: v.ultima_atualizacao || new Date().toISOString(),
                evitarCriacaoPwaSeExistir: true
              }).catch(() => {});

              dispsBrutos.push({
                id: dispId,
                tenant_id: v.tenant_id,
                veiculo_id: v.id,
                identificador_hardware: dispImei,
                imei: dispImei,
                modelo_hardware: dispModelo,
                numero_chip_sim: tipoFonteAuto === 'obd_bluetooth' ? 'BLE Virtual' : tipoFonteAuto === 'celular' ? 'SIM do Aparelho' : '+5511999990000',
                operadora: dispOperadora,
                protocolo: dispProtocolo as any,
                porta_servidor: tipoFonteAuto === 'obd_bluetooth' ? 5027 : 5023,
                status_conexao: 'online',
                ultima_comunicacao: v.ultima_atualizacao || 'Ativo',
                tipo_fonte: tipoFonteAuto,
                veiculo_placa: v.placa,
                veiculo_modelo: `${v.marca || ''} ${v.modelo || ''}`.trim()
              });
            }
          }
        }

        const disps = deduplicarDispositivosRastreador(dispsBrutos);
        localDb.setDispositivos(disps, tid);
        return disps;
      } catch (eSb) {
        console.warn('[Supabase] Falha ao consultar rastreadores no Supabase:', eSb);
      }
    }

    if (this.isConfigured) {
      try {
        const sql = `
          SELECT 
            d.*,
            v.placa AS veiculo_placa,
            v.modelo AS veiculo_modelo,
            v.tipo_fonte_rastreamento AS veic_tipo_fonte
          FROM dispositivos_rastreador d
          LEFT JOIN veiculos v ON v.id = d.veiculo_id
          WHERE d.tenant_id = ?
          ORDER BY d.criado_em DESC;
        `;
        const res = await this.executeD1Http<any>(sql, [tid]);
        if (res.success) {
          const disps: DispositivoRastreador[] = (res.results || []).map(r => ({
            id: r.id,
            tenant_id: r.tenant_id,
            veiculo_id: r.veiculo_id,
            imei: r.imei,
            modelo_hardware: r.modelo_hardware || r.modelo_aparelho || (r.tipo_fonte === 'obd_bluetooth' ? 'OBD2 Bluetooth (ELM327)' : 'Teltonika FMB920 4G'),
            numero_chip_sim: r.numero_chip_sim || r.numero_chip || (r.tipo_fonte === 'obd_bluetooth' ? 'BLE Virtual' : '+5511999990000'),
            operadora: r.operadora || r.operadora_chip || (r.tipo_fonte === 'obd_bluetooth' ? 'Bluetooth BLE' : 'Vivo M2M 4G LTE'),
            protocolo: (r.protocolo || r.protocolo_comunicacao || (r.tipo_fonte === 'obd_bluetooth' ? 'pwa_gps' : 'teltonika')) as any,
            porta_servidor: Number(r.porta_servidor) || 5027,
            status_conexao: (r.status_conexao || r.status || 'online') as any,
            ultima_comunicacao: r.ultima_comunicacao || 'Agora',
            tipo_fonte: (r.tipo_fonte || 'obd2') as any,
            device_uuid: r.device_uuid || undefined,
            veiculo_placa: r.veiculo_placa || undefined,
            veiculo_modelo: r.veiculo_modelo || undefined
          }));

          localDb.setDispositivos(disps, tid);
          return disps;
        }
      } catch (e) {
        console.warn('[SupabaseApiClient] Falha ao carregar dispositivos do Supabase/Cache:', e);
      }
    }

    const locais = deduplicarDispositivosRastreador(localDb.getDispositivos(tid));
    const todosVeics = localDb.getVeiculos(null, tid);
    return locais.map(d => {
      if (d.veiculo_placa) return d;
      const v = todosVeics.find(ve => String(ve.id) === String(d.veiculo_id));
      return {
        ...d,
        veiculo_placa: v?.placa,
        veiculo_modelo: v ? `${v.marca || ''} ${v.modelo || ''}`.trim() : undefined
      };
    });
  }

  public async excluirDispositivo(id: string | number): Promise<boolean> {
    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.from('dispositivos_rastreador').delete().eq('id', String(id));
        await supabase.from('veiculos').update({ dispositivo_id: null }).eq('dispositivo_id', String(id));
      } catch (eSb) {
        console.warn('[Supabase] Falha ao excluir dispositivo no Supabase:', eSb);
      }
    }
    if (this.isConfigured) {
      try {
        const sql = 'DELETE FROM dispositivos_rastreador WHERE id = ?;';
        await this.executeD1Http(sql, [id]);
      } catch (e) {}
    }
    localDb.excluirDispositivo(id);
    return true;
  }

  public async getHistorico(
    veiculoId?: string | number, 
    tenantId?: string | number, 
    dataFiltro?: string,
    dataFim?: string,
    motoristaId?: string | number
  ): Promise<HistoricoPosicao[]> {
    const tid = tenantId || this.getTenantAtivoId();
    if (isSupabaseConfigured && supabase && (veiculoId || motoristaId)) {
      try {
        const posicoes = await buscarTodosPontosPaginadosSupabase(client => {
          let q = client
            .from('historico_posicoes')
            .select('*')
            .order('capturado_em', { ascending: true })
            .order('criado_em', { ascending: true });

          if (veiculoId && veiculoId !== 'todos') {
            q = q.eq('veiculo_id', String(veiculoId));
          }
          if (motoristaId && motoristaId !== 'todos') {
            q = q.eq('motorista_id', String(motoristaId));
          }
          if (tid) {
            q = q.eq('tenant_id', String(tid));
          }
          if (dataFiltro && dataFiltro !== 'todos') {
            if (dataFiltro === 'hoje' || dataFiltro === 'turno') {
              const hoje = new Date().toISOString().slice(0, 10);
              q = q.gte('capturado_em', `${hoje}T00:00:00Z`);
            } else if (dataFim && dataFim !== dataFiltro) {
              q = q.gte('capturado_em', `${dataFiltro}T00:00:00Z`).lte('capturado_em', `${dataFim}T23:59:59Z`);
            } else {
              q = q.gte('capturado_em', `${dataFiltro}T00:00:00Z`).lte('capturado_em', `${dataFiltro}T23:59:59Z`);
            }
          }
          return q;
        }, 1000);

        if (posicoes && posicoes.length > 0) {
          const mapeados = posicoes.map((r: any): HistoricoPosicao => ({
            id: r.id,
            tenant_id: r.tenant_id,
            veiculo_id: r.veiculo_id,
            dispositivo_id: r.dispositivo_id || 0,
            motorista_id: r.motorista_id || null,
            sessao_id: r.sessao_id || null,
            latitude: Number(r.latitude),
            longitude: Number(r.longitude),
            velocidade: Number(r.velocidade || 0),
            rumo: Number(r.rumo || 0),
            ignicao: Boolean(r.ignicao),
            temperatura_motor: r.temperatura_motor !== null && r.temperatura_motor !== undefined ? Number(r.temperatura_motor) : undefined,
            rpm: r.rpm !== null && r.rpm !== undefined ? Number(r.rpm) : undefined,
            tensao_bateria: r.tensao_bateria !== null && r.tensao_bateria !== undefined ? Number(r.tensao_bateria) : undefined,
            odometro: Number(r.odometro_km || r.odometro || 0),
            precisao_gps: r.precisao_gps !== null && r.precisao_gps !== undefined ? Number(r.precisao_gps) : undefined,
            distancia_percorrida_m: r.distancia_percorrida_m !== null && r.distancia_percorrida_m !== undefined ? Number(r.distancia_percorrida_m) : undefined,
            capturado_em: r.capturado_em || r.criado_em,
            data_hora: r.capturado_em || r.criado_em,
            data_hora_gps: r.capturado_em || r.criado_em,
            data_hora_servidor: r.criado_em,
            dados_extras_json: r.dados_extras_json || {}
          }));
          return normalizarPontosEOrdenarOdometro(mapeados);
        }
      } catch (e) {
        console.warn('Falha ao buscar histórico no Supabase/Cache:', e);
      }
    }
    return localDb.getHistorico(veiculoId, tid);
  }

  /**
   * Pontos de historico_posicoes de uma viatura dentro de uma sessão (sem limite de 1000/3000 pontos).
   */
  public async getHistoricoPeriodo(
    veiculoId: string | number,
    inicio: string,
    fim?: string | null,
    motoristaId?: string | number,
    sessaoId?: string | number | null
  ): Promise<HistoricoPosicao[]> {
    const tid = this.getTenantAtivoId();
    if (isSupabaseConfigured && supabase) {
      try {
        const posicoes = await buscarTodosPontosPaginadosSupabase(client => {
          let q = client
            .from('historico_posicoes')
            .select('*')
            .order('capturado_em', { ascending: true })
            .order('criado_em', { ascending: true });

          if (sessaoId) {
            q = q.eq('sessao_id', String(sessaoId));
          } else {
            if (veiculoId && veiculoId !== 'todos') {
              q = q.eq('veiculo_id', String(veiculoId));
            }
            if (inicio) {
              q = q.gte('capturado_em', inicio);
            }
            if (fim) {
              q = q.lte('capturado_em', fim);
            }
            if (motoristaId && motoristaId !== 'todos') {
              q = q.eq('motorista_id', String(motoristaId));
            }
          }
          return q;
        }, 1000);

        if (posicoes && posicoes.length > 0) {
          const mapeados = posicoes.map((r: any): HistoricoPosicao => ({
            id: r.id,
            tenant_id: r.tenant_id,
            veiculo_id: r.veiculo_id,
            dispositivo_id: r.dispositivo_id || 0,
            motorista_id: r.motorista_id || null,
            sessao_id: r.sessao_id || null,
            latitude: Number(r.latitude),
            longitude: Number(r.longitude),
            velocidade: Number(r.velocidade || 0),
            rumo: Number(r.rumo || 0),
            ignicao: Boolean(r.ignicao),
            temperatura_motor: r.temperatura_motor !== null && r.temperatura_motor !== undefined ? Number(r.temperatura_motor) : undefined,
            rpm: r.rpm !== null && r.rpm !== undefined ? Number(r.rpm) : undefined,
            tensao_bateria: r.tensao_bateria !== null && r.tensao_bateria !== undefined ? Number(r.tensao_bateria) : undefined,
            odometro: Number(r.odometro_km || r.odometro || 0),
            precisao_gps: r.precisao_gps !== null && r.precisao_gps !== undefined ? Number(r.precisao_gps) : undefined,
            distancia_percorrida_m: r.distancia_percorrida_m !== null && r.distancia_percorrida_m !== undefined ? Number(r.distancia_percorrida_m) : undefined,
            capturado_em: r.capturado_em || r.criado_em,
            data_hora: r.capturado_em || r.criado_em,
            data_hora_gps: r.capturado_em || r.criado_em,
            data_hora_servidor: r.criado_em,
            dados_extras_json: r.dados_extras_json || {}
          }));
          return normalizarPontosEOrdenarOdometro(mapeados);
        }
      } catch (e) {
        console.warn('Falha ao buscar histórico por período no Supabase/Cache:', e);
      }
    }
    const t1 = new Date(inicio).getTime();
    const t2 = fim ? new Date(fim).getTime() : Date.now();
    return localDb.getHistorico(veiculoId, tid).filter(p => {
      if (sessaoId && (p as any).sessao_id && String((p as any).sessao_id) === String(sessaoId)) {
        return true;
      }
      const t = new Date(p.data_hora_gps || p.data_hora).getTime();
      return isNaN(t) || (t >= t1 - 5000 && t <= t2 + 30000);
    });
  }

  /**
   * Expurgo dos pontos brutos de uma corrida finalizada (DESATIVADO TEMPORARIAMENTE).
   * Nenhum registro é apagado ao encerrar corridas.
   */
  public async expurgarPontosBrutosSessao(_params: {
    sessaoId: string | number;
    veiculoId: string | number;
    tenantId: string | number;
    iniciadoEm: string;
  }): Promise<number> {
    // Rotina de expurgo suspensa: mantém todos os registros em historico_posicoes
    return 0;
  }

  /**
   * Expurgo de sessão (DESATIVADO TEMPORARIAMENTE).
   * Apenas garante o status disponível da viatura sem apagar historico_posicoes.
   */
  public async expurgarPontosSessao(_sessaoId: string | number, veiculoId?: string | number): Promise<boolean> {
    if (this.isConfigured && veiculoId) {
      try {
        await this.executeD1Http(
          `UPDATE veiculos SET 
            status_operacional = 'disponivel', 
            motorista_ativo_id = NULL,
            motorista_id = NULL,
            ultima_velocidade = 0,
            ultimo_rpm = 0,
            ultima_ignicao = 0,
            ultima_atualizacao = datetime('now')
          WHERE id = ?;`,
          [String(veiculoId)]
        );
      } catch (err) {
        console.warn('[SupabaseApi] Falha ao atualizar status da viatura no encerramento:', err);
      }
    }
    return true;
  }

  /**
   * Limpeza simultânea Dual-Engine (Supabase / Cache Local + Supabase PostgreSQL)
   * Expurgando registros de telemetria (historico_posicoes) e corridas (sessoes_viatura)
   * mantendo a integridade cadastral de veículos, condutores e entidades.
   */
  public async limparHistoricoTelemetriaDualEngine(params: {
    tenantId: string | number;
    veiculoId?: string | number;
    escopo?: 'apenas_viatura' | 'todas_viaturas';
  }): Promise<{ d1Success: boolean; supabaseSuccess: boolean; error?: string }> {
    const tid = String(params.tenantId || this.getTenantAtivoId() || '');
    const escopo = params.escopo || (params.veiculoId ? 'apenas_viatura' : 'todas_viaturas');
    const veicId = params.veiculoId ? String(params.veiculoId) : undefined;

    const d1Action = async () => {
      if (!this.isConfigured) return true;

      // 1. Deletar histórico de posições
      let sqlPosicoes = '';
      let paramsPosicoes: any[] = [];
      if (escopo === 'apenas_viatura' && veicId) {
        sqlPosicoes = 'DELETE FROM historico_posicoes WHERE veiculo_id = ?' + (tid ? ' AND tenant_id = ?;' : ';');
        paramsPosicoes = tid ? [veicId, tid] : [veicId];
      } else {
        sqlPosicoes = tid ? 'DELETE FROM historico_posicoes WHERE tenant_id = ?;' : 'DELETE FROM historico_posicoes;';
        paramsPosicoes = tid ? [tid] : [];
      }
      const resPos = await this.executeD1Http(sqlPosicoes, paramsPosicoes);
      if (!resPos.success) {
        throw new Error(`historico_posicoes: ${resPos.error}`);
      }

      // 2. Deletar sessões de viatura
      let sqlSessoes = '';
      let paramsSessoes: any[] = [];
      if (escopo === 'apenas_viatura' && veicId) {
        sqlSessoes = 'DELETE FROM sessoes_viatura WHERE veiculo_id = ?' + (tid ? ' AND tenant_id = ?;' : ';');
        paramsSessoes = tid ? [veicId, tid] : [veicId];
      } else {
        sqlSessoes = tid ? 'DELETE FROM sessoes_viatura WHERE tenant_id = ?;' : 'DELETE FROM sessoes_viatura;';
        paramsSessoes = tid ? [tid] : [];
      }
      const resSes = await this.executeD1Http(sqlSessoes, paramsSessoes);
      if (!resSes.success) {
        throw new Error(`sessoes_viatura: ${resSes.error}`);
      }

      return true;
    };

    const supabaseAction = async () => {
      if (!isSupabaseConfigured || !supabase) return true;

      // 1. Deletar histórico de posições no Supabase
      let queryPos = supabase.from('historico_posicoes').delete();
      if (escopo === 'apenas_viatura' && veicId) {
        queryPos = queryPos.eq('veiculo_id', veicId);
        if (tid) queryPos = queryPos.eq('tenant_id', tid);
      } else if (tid) {
        queryPos = queryPos.eq('tenant_id', tid);
      } else {
        queryPos = queryPos.neq('id', '00000000-0000-0000-0000-000000000000');
      }
      const { error: errPos } = await queryPos;
      if (errPos) {
        throw new Error(`Supabase historico_posicoes: ${errPos.message}`);
      }

      // 2. Deletar sessões de viatura no Supabase
      let querySes = supabase.from('sessoes_viatura').delete();
      if (escopo === 'apenas_viatura' && veicId) {
        querySes = querySes.eq('veiculo_id', veicId);
        if (tid) querySes = querySes.eq('tenant_id', tid);
      } else if (tid) {
        querySes = querySes.eq('tenant_id', tid);
      } else {
        querySes = querySes.neq('id', '00000000-0000-0000-0000-000000000000');
      }
      const { error: errSes } = await querySes;
      if (errSes) {
        throw new Error(`Supabase sessoes_viatura: ${errSes.message}`);
      }

      return true;
    };

    // Executa broadcast em ambos os bancos
    const resultado = await dbRouter.executeBroadcast(d1Action, supabaseAction);

    // Limpa cache local em memória e storage
    if (escopo === 'apenas_viatura' && veicId) {
      localDb.historico = localDb.historico.filter(h => String(h.veiculo_id) !== veicId);
      localDb.limparSessoesViatura(veicId);
    } else {
      localDb.historico = [];
      localDb.limparSessoesViatura();
    }
    localDb.save('frotas360_historico_v2', localDb.historico);

    return {
      d1Success: resultado.d1Success,
      supabaseSuccess: resultado.supabaseSuccess,
      error: resultado.error
    };
  }

  public async limparHistoricoPosicoes(params: {
    veiculoId?: string | number;
    tenantId: string | number;
    escopo: 'apenas_viatura' | 'todas_viaturas';
  }): Promise<boolean> {
    const res = await this.limparHistoricoTelemetriaDualEngine({
      tenantId: params.tenantId,
      veiculoId: params.veiculoId,
      escopo: params.escopo
    });
    return res.d1Success;
  }

  /**
   * Sincronização em lote de posições offline (GPS Mobile / OBD2) com Supabase / Cache Local
   */
  public async salvarLotePosicoes(pontos: PontoOfflineFila[]): Promise<boolean> {
    if (!pontos || pontos.length === 0) return true;

    console.log(`[SupabaseApi] Sincronizando ${pontos.length} posições de rastreamento com dbRouter...`);

    const d1Action = async (): Promise<boolean> => {
      if (!this.isConfigured) return true;
      const statements: Array<{ sql: string; params: any[] }> = [];

      pontos.forEach(p => {
        const v = localDb.getVeiculos().find(veic => String(veic.id) === String(p.veiculo_id));
        const tenantSeguro = (p as any).tenant_id || v?.tenant_id || (this as any).tenantId || this.getTenantAtivoId() || 'tenant-pmcv';
        const dispositivoSeguro = (p as any).dispositivo_id || v?.dispositivo_id || p.device_uuid || `disp-obd-${p.veiculo_id}` || 'disp-pwa-celular';
        const motoristaSeguro = p.motorista_id ? String(p.motorista_id) : null;
        const sessaoSegura = p.sessao_id ? String(p.sessao_id) : null;
        const odometroKm = Number(v?.odometro_km || (p as any).odometro_km || 0);
        const ignicaoNum = Number(p.velocidade || 0) > 0 || Number(p.rpm || 0) > 400 ? 1 : (p.ignicao ? 1 : 0);

        const pontoId = p.id || `pt-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
        const pAny = p as any;
        const dataHoraReal = pAny.data_hora_gps || pAny.data_hora || (pAny.timestamp ? new Date(pAny.timestamp).toISOString().replace('T', ' ').substring(0, 19) : new Date().toISOString().replace('T', ' ').substring(0, 19));
        statements.push({
          sql: `INSERT INTO historico_posicoes (
            id, tenant_id, veiculo_id, dispositivo_id, motorista_id, sessao_id,
            latitude, longitude, velocidade, rumo, ignicao,
            rpm, temperatura_motor, tensao_bateria, odometro_km,
            data_hora_gps, data_hora_servidor, sincronizado_em
          ) VALUES (
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, datetime('now'), datetime('now')
          );`,
          params: [
            String(pontoId),
            String(tenantSeguro),
            String(p.veiculo_id),
            String(dispositivoSeguro),
            motoristaSeguro,
            sessaoSegura,
            Number(p.latitude),
            Number(p.longitude),
            Number(p.velocidade || 0),
            Number(p.rumo || 0),
            ignicaoNum,
            p.rpm !== undefined && p.rpm !== null ? Number(p.rpm) : null,
            p.temperatura_motor !== undefined && p.temperatura_motor !== null ? Number(p.temperatura_motor) : null,
            p.tensao_bateria !== undefined && p.tensao_bateria !== null ? Number(p.tensao_bateria) : null,
            odometroKm ? Number(odometroKm) : null,
            String(dataHoraReal)
          ]
        });

        statements.push({
          sql: `UPDATE veiculos 
                SET ultima_latitude = ?, ultima_longitude = ?, ultima_velocidade = ?,
                    ultimo_rpm = ?, ultima_tensao_bateria = COALESCE(?, ultima_tensao_bateria),
                    ultima_ignicao = 1, ultimo_rumo = ?,
                    status_operacional = 'em_transito',
                    ultima_atualizacao = datetime('now'),
                    sincronizado_em = datetime('now')
                WHERE id = ?;`,
          params: [
            Number(p.latitude),
            Number(p.longitude),
            Number(p.velocidade || 0),
            Number(p.rpm || 0),
            p.tensao_bateria !== undefined && p.tensao_bateria !== null ? Number(p.tensao_bateria) : null,
            Number(p.rumo || 0),
            String(p.veiculo_id)
          ]
        });
      });

      try {
        const ok = await this.batch(statements);
        return !!ok;
      } catch (err) {
        console.warn('[SupabaseApi] Falha no batch HTTP de posições:', err);
        return false;
      }
    };

    const supabaseAction = async (): Promise<boolean> => {
      if (!supabase) return false;
      try {
        // Garantia obrigatória das sessões pai em public.sessoes_viatura antes de gravar o lote (evita FK 23503 e sessao_id = null)
        const sessoesValidas = new Set<string>();
        const amostraPorSessao = new Map<string, typeof pontos[number]>();
        for (const pt of pontos) {
          if (pt.sessao_id && String(pt.sessao_id).trim() && String(pt.sessao_id) !== 'sem_sessao') {
            const sKey = String(pt.sessao_id).trim();
            if (!amostraPorSessao.has(sKey)) amostraPorSessao.set(sKey, pt);
          }
        }
        for (const [sKey, pt] of amostraPorSessao.entries()) {
          const okSess = await garantirSessaoViaturaNoSupabase({
            sessaoId: sKey,
            veiculoId: String(pt.veiculo_id),
            motoristaId: pt.motorista_id || null,
            tenantId: pt.tenant_id || this.getTenantAtivoId(),
            iniciadoEm: pt.capturado_em || new Date().toISOString(),
            hodometroInicial: pt.odometro_km ?? 0
          });
          if (okSess) sessoesValidas.add(sKey);
        }

        // Deduplicação estrita de pontos em lote antes da inserção
        const pontosAdaptados: PontoTelemetriaItem[] = pontos.map(p => {
          const pAny = p as any;
          return {
            sessaoId: p.sessao_id ? String(p.sessao_id) : null,
            veiculoId: String(p.veiculo_id),
            tenantId: p.tenant_id,
            latitude: Number(p.latitude),
            longitude: Number(p.longitude),
            velocidade: Number(p.velocidade || 0),
            rpm: p.rpm !== undefined && p.rpm !== null ? Number(p.rpm) : 0,
            ignicao: p.ignicao ? 1 : 0,
            distanciaPercorridaM: p.distancia_percorrida_m !== undefined && p.distancia_percorrida_m !== null ? Number(p.distancia_percorrida_m) : 0,
            odometroKm: p.odometro_km !== undefined && p.odometro_km !== null ? Number(p.odometro_km) : null,
            precisaoGps: p.precisao_gps || p.precisao || null,
            tensaoBateria: p.tensao_bateria,
            temperaturaMotor: p.temperatura_motor,
            rumo: p.rumo,
            capturadoEm: p.capturado_em || pAny.data_hora_gps || pAny.data_hora || (pAny.timestamp ? new Date(pAny.timestamp).toISOString() : new Date().toISOString())
          };
        });
        const pontosDeduplicados = deduplicarPontosLoteEstrito(pontosAdaptados);
        if (pontosDeduplicados.length === 0) return true;

        const rowsSupabase = pontosDeduplicados.map(p => {
          const v = localDb.getVeiculos().find(veic => String(veic.id) === String(p.veiculoId));
          const tenantSeguro = (p as any).tenant_id || (p as any).tenantId || v?.tenant_id || (this as any).tenantId || this.getTenantAtivoId() || 'tenant-pmcv';
          const sessaoSegura = p.sessaoId && sessoesValidas.has(String(p.sessaoId)) ? String(p.sessaoId) : null;
          const ignicaoNum = Number(p.velocidade || 0) > 0 || Number(p.rpm || 0) > 400 ? 1 : (p.ignicao ? 1 : 0);
          const odometroKmVeic = Number(v?.odometro_km || p.odometroKm || 0);
          const dataHoraCriado = p.capturadoEm || new Date().toISOString();

          return {
            tenant_id: tenantSeguro,
            sessao_id: sessaoSegura,
            veiculo_id: String(p.veiculoId),
            latitude: Number(p.latitude),
            longitude: Number(p.longitude),
            velocidade: Number(p.velocidade || 0),
            rpm: p.rpm !== undefined && p.rpm !== null ? Number(p.rpm) : 0,
            tensao_bateria: p.tensaoBateria !== undefined && p.tensaoBateria !== null ? Number(p.tensaoBateria) : null,
            temperatura_motor: p.temperaturaMotor !== undefined && p.temperaturaMotor !== null ? Number(p.temperaturaMotor) : null,
            ignicao: Boolean(ignicaoNum === 1),
            precisao_gps: p.precisaoGps !== undefined && p.precisaoGps !== null ? Number(p.precisaoGps) : null,
            distancia_percorrida_m: p.distanciaPercorridaM !== undefined && p.distanciaPercorridaM !== null ? Number(p.distanciaPercorridaM) : 0,
            odometro_km: p.odometroKm !== undefined && p.odometroKm !== null ? Number(Number(p.odometroKm).toFixed(2)) : (odometroKmVeic || null),
            evento_tipo: 'TRACKING_BATCH',
            criado_em: dataHoraCriado,
            capturado_em: dataHoraCriado
          };
        });

        const resLote = await inserirLoteHistoricoPosicoesComTolerancia(rowsSupabase);

        if (!resLote.ok) {
          console.warn('[Supabase Batch Telemetria] Erro ao inserir posições:', resLote.erro);
        }

        // Atualiza snapshot de cada veículo afetado
        const veicIds = Array.from(new Set(pontos.map(pt => String(pt.veiculo_id))));
        for (const vId of veicIds) {
          const ultPonto = [...pontos].reverse().find(pt => String(pt.veiculo_id) === vId);
          if (ultPonto) {
            const ignicaoNum = Number(ultPonto.velocidade || 0) > 0 || Number(ultPonto.rpm || 0) > 400 ? 1 : (ultPonto.ignicao ? 1 : 0);
            await supabase
              .from('veiculos')
              .update({
                ultima_latitude: Number(ultPonto.latitude),
                ultima_longitude: Number(ultPonto.longitude),
                ultima_velocidade: Number(ultPonto.velocidade || 0),
                ultimo_rumo: Number(ultPonto.rumo || 0),
                ultima_ignicao: ignicaoNum,
                ultimo_rpm: ultPonto.rpm !== undefined && ultPonto.rpm !== null ? Number(ultPonto.rpm) : 0,
                ultima_temperatura_motor: ultPonto.temperatura_motor !== undefined && ultPonto.temperatura_motor !== null ? Number(ultPonto.temperatura_motor) : null,
                ultima_tensao_bateria: ultPonto.tensao_bateria !== undefined && ultPonto.tensao_bateria !== null ? Number(ultPonto.tensao_bateria) : null,
                status_operacional: 'em_transito',
                ultima_atualizacao: new Date().toISOString()
              })
              .eq('id', vId);
          }
        }

        return true;
      } catch (sbErr) {
        console.warn('[Supabase Batch Telemetria] Exceção ao gravar lote no Supabase:', sbErr);
        return false;
      }
    };

    const sucesso = await dbRouter.executeWrite(d1Action, supabaseAction);

    pontos.forEach(p => {
      localDb.adicionarPontoHistorico(p);
      localDb.atualizarLocalizacaoVeiculo(
        p.veiculo_id,
        Number(p.latitude),
        Number(p.longitude),
        Number(p.velocidade || 0),
        Number(p.rumo || 0)
      );
    });

    return sucesso;
  }

  /**
   * Envia uma coordenada GPS real diretamente para o Supabase e atualiza localização do veículo
   */
  public async enviarPosicaoReal(dados: {
    veiculo_id: string | number;
    tenant_id?: string | number | null;
    dispositivo_id?: string | null;
    device_uuid?: string | null;
    latitude: number;
    longitude: number;
    velocidade?: number;
    rumo?: number;
    origem?: 'celular' | 'obd_bluetooth' | 'obd_4g' | string;
    precisao?: number;
    ignicao?: number | boolean;
    rpm?: number;
    motorista_id?: string | number | null;
    motorista_nome?: string | null;
    sessao_id?: string | number | null;
    velocidade_minima?: number;
    forcar_historico?: boolean;
    status_operacional?: 'em_transito' | 'parado_ligado' | 'desligado' | 'disponivel' | StatusOperacionalVeiculo;
  }): Promise<boolean> {
    const {
      veiculo_id,
      tenant_id,
      dispositivo_id,
      device_uuid,
      latitude,
      longitude,
      velocidade = 0,
      rumo = 0,
      origem = 'celular',
      precisao,
      ignicao = 1,
      rpm = 0,
      motorista_id,
      motorista_nome,
      sessao_id,
      velocidade_minima,
      forcar_historico = false,
      status_operacional
    } = dados;

    const agoraIso = new Date().toISOString();
    const pontoId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `pt-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
    const isCelular = origem === 'celular';

    const v = localDb.getVeiculos().find(veic => String(veic.id) === String(veiculo_id));
    const velMin = velocidade_minima 
      ?? v?.velocidade_minima_rastreio 
      ?? (Number(typeof localStorage !== 'undefined' ? localStorage.getItem(`frotas360_vel_min_${veiculo_id}`) : null) || 2.0);

    const ignicaoNum = Number(ignicao ? 1 : 0);
    const statusOp = status_operacional || (ignicaoNum === 0 ? 'desligado' : 'em_transito');

    const tenantId = tenant_id || v?.tenant_id || this.getTenantAtivoId() || 'tenant-pmcv';
    const dispositivoId = dispositivo_id || v?.dispositivo_id || device_uuid || 'app-condutor-apk';
    const odometroKm = Number(v?.odometro_km || 0);

    // 1. Grava no banco ativo via dbRouter (Supabase ou Local)
    const d1Action = async (): Promise<boolean> => {
      if (!this.isConfigured) return true;
      try {
        const pontoIdD1 = dados.forcar_historico || `pt-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
        const dadosAny = dados as any;
        const dataHoraReal = dadosAny.data_hora_gps || dadosAny.data_hora || (dadosAny.timestamp ? new Date(dadosAny.timestamp).toISOString().replace('T', ' ').substring(0, 19) : new Date().toISOString().replace('T', ' ').substring(0, 19));
        const tenantSeguro = dadosAny.tenant_id || tenantId || (this as any).tenantId || this.getTenantAtivoId() || 'tenant-pmcv';
        const dispositivoSeguro = dadosAny.dispositivo_id || dispositivoId || `disp-obd-${veiculo_id}` || 'disp-pwa-celular';

        const sqlHist = `
          INSERT INTO historico_posicoes (
            id,
            tenant_id,
            veiculo_id,
            dispositivo_id,
            motorista_id,
            sessao_id,
            latitude,
            longitude,
            velocidade,
            rumo,
            ignicao,
            rpm,
            temperatura_motor,
            tensao_bateria,
            odometro_km,
            data_hora_gps,
            data_hora_servidor,
            sincronizado_em
          ) VALUES (
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, datetime('now'), datetime('now')
          );
        `;

        const paramsHist = [
          String(pontoIdD1),
          String(tenantSeguro),
          String(veiculo_id),
          String(dispositivoSeguro),
          motorista_id ? String(motorista_id) : null,
          sessao_id ? String(sessao_id) : null,
          Number(latitude),
          Number(longitude),
          Number(velocidade || 0),
          Number(rumo || 0),
          ignicaoNum,
          dadosAny.rpm !== undefined && dadosAny.rpm !== null ? Number(dadosAny.rpm) : (rpm ? Number(rpm) : null),
          dadosAny.temperatura_motor !== undefined && dadosAny.temperatura_motor !== null ? Number(dadosAny.temperatura_motor) : null,
          dadosAny.tensao_bateria !== undefined && dadosAny.tensao_bateria !== null ? Number(dadosAny.tensao_bateria) : null,
          dadosAny.odometro_km !== undefined && dadosAny.odometro_km !== null ? Number(dadosAny.odometro_km) : null,
          String(dataHoraReal)
        ];

        const sqlVeic = `
          UPDATE veiculos
          SET ultima_latitude = ?, ultima_longitude = ?, ultima_velocidade = ?, ultimo_rumo = ?, ultima_ignicao = ?, ultimo_rpm = ?,
              status_operacional = ?,
              ultima_atualizacao = datetime('now'),
              sincronizado_em = datetime('now')
          WHERE id = ?;
        `;
        const paramsVeic = [
          Number(latitude),
          Number(longitude),
          Number(velocidade),
          Number(rumo),
          ignicaoNum,
          Number(rpm || 0),
          statusOp,
          String(veiculo_id)
        ];

        const res = await this.batch([
          { sql: sqlVeic, params: paramsVeic },
          { sql: sqlHist, params: paramsHist }
        ]);
        return !!res;
      } catch (err) {
        console.warn('[SupabaseApi] Erro ao gravar posição em tempo real no Supabase/Cache:', err);
        return false;
      }
    };

    const supabaseAction = async (): Promise<boolean> => {
      if (!supabase) return false;
      try {
        const dadosAny = dados as any;
        const tenantSeguro = dadosAny.tenant_id || tenantId || (this as any).tenantId || this.getTenantAtivoId() || 'tenant-pmcv';
        let sessaoValida: string | null = null;
        if (sessao_id && String(sessao_id).trim() && String(sessao_id) !== 'sem_sessao') {
          const okGarantia = await garantirSessaoViaturaNoSupabase({
            sessaoId: String(sessao_id).trim(),
            veiculoId: String(veiculo_id),
            motoristaId: dadosAny.motorista_id || null,
            tenantId: tenantSeguro,
            hodometroInicial: dadosAny.odometro_km ?? odometroKm ?? 0
          });
          if (okGarantia) sessaoValida = String(sessao_id).trim();
        }

        const dataHoraCriado = dadosAny.data_hora_gps || dadosAny.data_hora || (dadosAny.timestamp ? new Date(dadosAny.timestamp).toISOString() : new Date().toISOString());

        const { error: insErr } = await supabase
          .from('historico_posicoes')
          .insert({
            id: pontoId,
            tenant_id: tenantSeguro,
            sessao_id: sessaoValida,
            veiculo_id: String(veiculo_id),
            latitude: Number(latitude),
            longitude: Number(longitude),
            velocidade: Number(velocidade || 0),
            rpm: dadosAny.rpm !== undefined && dadosAny.rpm !== null ? Number(dadosAny.rpm) : (rpm ? Number(rpm) : null),
            tensao_bateria: dadosAny.tensao_bateria !== undefined && dadosAny.tensao_bateria !== null ? Number(dadosAny.tensao_bateria) : null,
            temperatura_motor: dadosAny.temperatura_motor !== undefined && dadosAny.temperatura_motor !== null ? Number(dadosAny.temperatura_motor) : null,
            ignicao: Boolean(ignicaoNum === 1),
            precisao_gps: dadosAny.precisao_gps !== undefined && dadosAny.precisao_gps !== null ? Number(dadosAny.precisao_gps) : (precisao !== undefined && precisao !== null ? Number(precisao) : null),
            distancia_percorrida_m: dadosAny.distancia_percorrida_m !== undefined && dadosAny.distancia_percorrida_m !== null ? Number(dadosAny.distancia_percorrida_m) : null,
            odometro_km: dadosAny.odometro_km !== undefined && dadosAny.odometro_km !== null ? Number(Number(dadosAny.odometro_km).toFixed(2)) : (odometroKm || null),
            evento_tipo: 'posicao_real',
            criado_em: dataHoraCriado,
            capturado_em: dataHoraCriado
          });

        if (insErr) {
          console.warn('[Supabase Posicao Real] Erro ao inserir:', insErr);
        }

        const { error: updErr } = await supabase
          .from('veiculos')
          .update({
            ultima_latitude: Number(latitude),
            ultima_longitude: Number(longitude),
            ultima_velocidade: Number(velocidade || 0),
            ultimo_rumo: Number(rumo || 0),
            ultima_ignicao: ignicaoNum,
            ultimo_rpm: Number(rpm || 0),
            status_operacional: statusOp,
            ultima_atualizacao: new Date().toISOString()
          })
          .eq('id', String(veiculo_id));

        if (updErr) {
          console.warn('[Supabase Posicao Real] Erro ao atualizar veiculos:', updErr);
        }

        return true;
      } catch (sbErr) {
        console.warn('[Supabase Posicao Real] Exceção:', sbErr);
        return false;
      }
    };

    await dbRouter.executeWrite(d1Action, supabaseAction);

    localDb.atualizarLocalizacaoVeiculo(veiculo_id, latitude, longitude, velocidade, rumo);

    const ponto: PontoOfflineFila = {
      id: pontoId,
      veiculo_id,
      motorista_id: motorista_id || null,
      motorista_nome: motorista_nome || null,
      sessao_id: sessao_id || null,
      device_uuid: String(dispositivoId),
      latitude,
      longitude,
      velocidade,
      rumo,
      precisao,
      ignicao: ignicao ? 1 : 0,
      capturado_em: agoraIso,
      fonte_dado: isCelular ? 'celular' : 'obd_bluetooth'
    };

    localDb.adicionarPontoHistorico(ponto);
    return true;
  }

  /**
   * Envia o pacote de telemetria em tempo real para o Supabase / Cache Local
   * Atualiza a tabela veiculos e insere em historico_posicoes garantindo todos os campos NOT NULL
   */
  public async enviarTelemetriaPosicao(dados: {
    veiculo_id: string | number;
    tenant_id?: string | number;
    dispositivo_id?: string | null;
    device_uuid?: string | null;
    motorista_id?: string | number | null;
    sessao_id?: string | number | null;
    latitude: number;
    longitude: number;
    velocidade: number;
    rumo?: number;
    ignicao?: number;
    status_operacional?: string;
    gravar_historico?: boolean;
    rpm?: number;
    temperatura_motor?: number;
    tensao_bateria?: number;
    nivel_combustivel?: number;
    odometro_km?: number | null;
    odometro_hardware?: number | null;
    precisao_gps?: number | null;
    distancia_percorrida_m?: number | null;
    distancia_obd_m?: number | null;
    tipo_hardware?: 'celular' | 'obd_bluetooth' | 'obd_4g' | 'hibrido' | string;
    dados_extras_json?: string | Record<string, any> | null;
    evento_tipo?: string;
  }): Promise<boolean> {
    const pontoId = `pt-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
    const veicIdStr = String(dados.veiculo_id);
    const agora = Date.now();
    const isOrigem4G = dados.tipo_hardware === 'obd_4g' || (dados.dispositivo_id && String(dados.dispositivo_id).startsWith('disp-4g'));

    // Registro de telemetria 4G e contingência no modo Híbrido Automático
    if (isOrigem4G) {
      ultimosPacotes4GMap.set(veicIdStr, agora);
    } else {
      // Pacote originado do celular: no modo Híbrido, se recebemos sinal do 4G nos últimos 60s, prioriza o 4G
      const ultimoSinal4G = ultimosPacotes4GMap.get(veicIdStr) || 0;
      const veiculoCache = localDb.getVeiculos().find(v => String(v.id) === veicIdStr);
      const isModoHibrido = veiculoCache?.tipo_fonte_rastreamento === 'hibrido';

      if (isModoHibrido && (agora - ultimoSinal4G) < 60000) {
        console.log(`[FusaoHibrida] Pacote do celular descartado para a viatura ${veicIdStr}: 4G ativo há ${(agora - ultimoSinal4G) / 1000}s`);
        return true;
      }
    }

    const payload = {
      action: 'enviarTelemetriaPosicao',
      ponto_id: pontoId,
      veiculo_id: veicIdStr,
      tenant_id: String(dados.tenant_id || this.getTenantAtivoId() || 'tenant-pmcv'),
      dispositivo_id: dados.dispositivo_id || dados.device_uuid || 'app-condutor-apk',
      device_uuid: dados.device_uuid || 'app-condutor-apk',
      motorista_id: dados.motorista_id ? String(dados.motorista_id) : null,
      sessao_id: dados.sessao_id ? String(dados.sessao_id) : null,
      latitude: Number(dados.latitude),
      longitude: Number(dados.longitude),
      velocidade: Number(dados.velocidade || 0),
      rumo: Number(dados.rumo || 0),
      ignicao: Number(dados.ignicao !== undefined ? dados.ignicao : 1),
      status_operacional: dados.status_operacional || (Number(dados.velocidade || 0) >= 3.5 ? 'em_transito' : 'parado_ligado'),
      gravar_historico: dados.gravar_historico !== undefined ? dados.gravar_historico : true,
      rpm: Number(dados.rpm || 0),
      temperatura_motor: dados.temperatura_motor ? Number(dados.temperatura_motor) : null,
      tensao_bateria: dados.tensao_bateria ? Number(dados.tensao_bateria) : null,
      nivel_combustivel: dados.nivel_combustivel ? Number(dados.nivel_combustivel) : null,
      odometro_km: dados.odometro_km !== undefined && dados.odometro_km !== null ? Number(Number(dados.odometro_km).toFixed(2)) : null,
      odometro_hardware: dados.odometro_hardware !== undefined && dados.odometro_hardware !== null ? Number(dados.odometro_hardware) : null,
      precisao_gps: dados.precisao_gps !== undefined && dados.precisao_gps !== null ? Number(dados.precisao_gps) : null,
      distancia_percorrida_m: dados.distancia_percorrida_m !== undefined && dados.distancia_percorrida_m !== null ? Number(dados.distancia_percorrida_m) : null,
      distancia_obd_m: dados.distancia_obd_m !== undefined && dados.distancia_obd_m !== null ? Number(dados.distancia_obd_m) : null,
      tipo_hardware: dados.tipo_hardware || (isOrigem4G ? 'obd_4g' : 'celular'),
      dados_extras_json: dados.dados_extras_json
        ? (typeof dados.dados_extras_json === 'string' ? dados.dados_extras_json : JSON.stringify(dados.dados_extras_json))
        : null,
      evento_tipo: dados.evento_tipo || 'TRACKING'
    };

    const d1Action = async (): Promise<boolean> => {
      localDb.atualizarLocalizacaoVeiculo(dados.veiculo_id, dados.latitude, dados.longitude, dados.velocidade, dados.rumo);
      return true;
    };

    const supabaseAction = async (): Promise<boolean> => {
      if (!supabase) return false;
      try {
        const agoraDate = new Date();
        const agoraIso = agoraDate.toISOString();
        const agoraMs = agoraDate.getTime();
        const segundoUtcAtual = Math.floor(agoraMs / 1000);
        const prevVeic = ultimoEnvioHistoricoPorVeiculoMap.get(veicIdStr);

        let sessaoIdValida: string | null = null;
        if (payload.sessao_id && String(payload.sessao_id).trim() && String(payload.sessao_id) !== 'sem_sessao') {
          const okGarantia = await garantirSessaoViaturaNoSupabase({
            sessaoId: String(payload.sessao_id).trim(),
            veiculoId: veicIdStr,
            motoristaId: payload.motorista_id || null,
            tenantId: String(payload.tenant_id || this.getTenantAtivoId() || 'tenant-pmcv'),
            iniciadoEm: agoraIso,
            hodometroInicial: payload.odometro_km ?? 0
          });
          if (okGarantia) {
            sessaoIdValida = String(payload.sessao_id).trim();
          }
        } else {
          // Associa automaticamente sessao_id se houver turno ativo para esta viatura
          try {
            const { data: sessaoAtivaDb } = await supabase
              .from('sessoes_viatura')
              .select('id')
              .eq('veiculo_id', veicIdStr)
              .in('status_sessao', STATUS_SESSAO_ATIVOS_COMPAT)
              .order('iniciado_em', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (sessaoAtivaDb?.id) {
              sessaoIdValida = String(sessaoAtivaDb.id);
            }
          } catch {}
        }

        // Calcula distância real caso venha ausente/zerada com deslocamento real detectado
        let distFinalM = payload.distancia_percorrida_m !== null && payload.distancia_percorrida_m !== undefined
          ? Number(payload.distancia_percorrida_m)
          : 0;
        if (distFinalM <= 0 && prevVeic && prevVeic.lat !== 0 && prevVeic.lng !== 0 && (payload.latitude !== 0 || payload.longitude !== 0)) {
          const dCalc = calcularHaversineMetros(prevVeic.lat, prevVeic.lng, Number(payload.latitude), Number(payload.longitude));
          const dtSec = Math.max(0.5, (agoraMs - prevVeic.timeMs) / 1000);
          if (dCalc >= 2 && dCalc <= 1500 && (dCalc / dtSec) <= 50) {
            distFinalM = Number(dCalc.toFixed(2));
          }
        }

        // Blindagem monotônica de odômetro (nunca permite regressão abaixo do último odômetro conhecido da viatura)
        const veicLocalCache = localDb.getVeiculos().find(v => String(v.id) === veicIdStr);
        const odoReferenciaAnterior = Math.max(
          prevVeic?.odometroKm || 0,
          Number(veicLocalCache?.odometro_km || 0)
        );
        let odoSeguroKm: number | null = payload.odometro_km !== null && payload.odometro_km !== undefined
          ? Number(Number(payload.odometro_km).toFixed(2))
          : null;
        if (odoReferenciaAnterior > 0) {
          const minMonotonico = Number((odoReferenciaAnterior + (distFinalM > 0 ? distFinalM / 1000 : 0)).toFixed(2));
          if (odoSeguroKm === null || odoSeguroKm <= 0 || odoSeguroKm < odoReferenciaAnterior) {
            odoSeguroKm = minMonotonico;
          }
        }

        // Deduplicação prévia por (veiculo_id + segundo UTC) ou mesma coordenada exata < 1000ms
        const ehDuplicataImediata = Boolean(
          prevVeic && (
            prevVeic.segundoUtc === segundoUtcAtual ||
            (Math.abs(agoraMs - prevVeic.timeMs) < 1000 &&
              Math.abs(Number(payload.latitude) - prevVeic.lat) < 0.00001 &&
              Math.abs(Number(payload.longitude) - prevVeic.lng) < 0.00001)
          )
        );

        // Se gravar_historico for false ou for duplicata no mesmo segundo UTC, não duplica em historico_posicoes
        if (payload.gravar_historico !== false && !ehDuplicataImediata) {
          const { error: errPos } = await supabase.from('historico_posicoes').insert([{
            tenant_id: String(payload.tenant_id || this.getTenantAtivoId() || 'tenant-pmcv'),
            sessao_id: sessaoIdValida,
            veiculo_id: String(payload.veiculo_id),
            latitude: Number(payload.latitude),
            longitude: Number(payload.longitude),
            velocidade: Number(payload.velocidade || 0),
            rpm: Number(payload.rpm || 0),
            tensao_bateria: payload.tensao_bateria !== null && payload.tensao_bateria !== undefined ? Number(payload.tensao_bateria) : null,
            temperatura_motor: payload.temperatura_motor !== null && payload.temperatura_motor !== undefined ? Number(payload.temperatura_motor) : null,
            ignicao: Boolean(payload.ignicao),
            precisao_gps: payload.precisao_gps !== null && payload.precisao_gps !== undefined ? Number(payload.precisao_gps) : null,
            distancia_percorrida_m: distFinalM,
            odometro_km: odoSeguroKm,
            evento_tipo: payload.evento_tipo || 'TRACKING',
            criado_em: agoraIso,
            capturado_em: agoraIso
          }]);

          if (errPos && !isErroUniqueViolation23505(errPos)) {
            console.warn('[SupabaseTelemetria] Erro ao inserir no historico_posicoes:', errPos);
          } else {
            ultimoEnvioHistoricoPorVeiculoMap.set(veicIdStr, {
              segundoUtc: segundoUtcAtual,
              timeMs: agoraMs,
              lat: Number(payload.latitude),
              lng: Number(payload.longitude),
              odometroKm: Math.max(odoReferenciaAnterior, odoSeguroKm || 0),
              sessaoId: sessaoIdValida
            });
          }
        }

        // Atualização contínua na tabela veiculos do Supabase para refletir no mapa e CCO
        const updateVeicPayload: Record<string, any> = {
          ultima_latitude: Number(payload.latitude),
          ultima_longitude: Number(payload.longitude),
          ultima_velocidade: Number(payload.velocidade || 0),
          ultimo_rumo: Number(payload.rumo || 0),
          ultima_ignicao: payload.ignicao ? 1 : 0,
          ultimo_rpm: Number(payload.rpm || 0),
          status_operacional: payload.status_operacional || (Number(payload.velocidade || 0) >= 3.5 ? 'em_transito' : 'parado_ligado'),
          ultima_atualizacao: agoraIso
        };

        if (payload.temperatura_motor !== null && payload.temperatura_motor !== undefined) {
          updateVeicPayload.ultima_temperatura_motor = Number(payload.temperatura_motor);
        }
        if (payload.tensao_bateria !== null && payload.tensao_bateria !== undefined) {
          updateVeicPayload.ultima_tensao_bateria = Number(payload.tensao_bateria);
        }
        if (payload.nivel_combustivel !== null && payload.nivel_combustivel !== undefined) {
          updateVeicPayload.ultimo_nivel_combustivel = Number(payload.nivel_combustivel);
        }
        if (odoSeguroKm !== null && odoSeguroKm >= odoReferenciaAnterior) {
          updateVeicPayload.odometro_atual_km = odoSeguroKm;
          updateVeicPayload.odometro_km = odoSeguroKm;
          updateVeicPayload.hodometro_atual = odoSeguroKm;
        }
        if (payload.motorista_id) {
          updateVeicPayload.motorista_id = String(payload.motorista_id);
          updateVeicPayload.motorista_padrao_id = String(payload.motorista_id);
        }

        const { error: errVeic } = await supabase
          .from('veiculos')
          .update(updateVeicPayload)
          .eq('id', String(payload.veiculo_id));

        if (errVeic) {
          console.warn('[SupabaseTelemetria] Erro ao atualizar snapshot em veiculos:', errVeic);
        }

        localDb.atualizarLocalizacaoVeiculo(dados.veiculo_id, dados.latitude, dados.longitude, dados.velocidade, dados.rumo);
        return true;
      } catch (err) {
        console.warn('[SupabaseTelemetria] Exceção ao gravar telemetria:', err);
        return false;
      }
    };

    return await dbRouter.executeWrite(d1Action, supabaseAction);
  }

  /**
   * Finaliza o turno do condutor e marca o veículo como desligado / offline
   */
  public async encerrarTurnoCondutor(
    veiculoId: string | number,
    motoristaId?: string | number | null,
    dadosFinais?: Partial<SessaoViatura>
  ): Promise<boolean> {
    const sAtiva = localDb.getSessaoAtivaVeiculo(veiculoId);
    const targetSessaoId = dadosFinais?.id || sAtiva?.id;

    // Se houver dados de fechamento e uma sessão identificada, consolida nos dois bancos via encerrarSessaoViatura
    if (targetSessaoId && dadosFinais) {
      await this.encerrarSessaoViatura(targetSessaoId, {
        ...dadosFinais,
        veiculo_id: veiculoId
      }).catch(err => console.warn('[SupabaseApi] Falha na persistência dual ao encerrar sessão:', err));
    }

    const d1Encerramento = async () => {
      return true;
    };

    const supabaseEncerramento = async () => {
      if (!isSupabaseConfigured || !supabase) return true;
      try {
        const agoraIso = new Date().toISOString();
        if (targetSessaoId) {
          const distGpsCalc = dadosFinais?.distancia_gps_m !== undefined && dadosFinais?.distancia_gps_m !== null
            ? Math.round(Number(dadosFinais.distancia_gps_m))
            : 0;
          const distObdCalc = dadosFinais?.distancia_obd_m !== undefined && dadosFinais?.distancia_obd_m !== null
            ? Math.round(Number(dadosFinais.distancia_obd_m))
            : 0;
          const distKmCalc = dadosFinais?.distancia_final_m !== undefined && dadosFinais?.distancia_final_m !== null
            ? Number((Number(dadosFinais.distancia_final_m) / 1000).toFixed(2))
            : (dadosFinais?.distancia_km ? Number(dadosFinais.distancia_km) : Number((Math.max(distGpsCalc, distObdCalc) / 1000).toFixed(2)));
          const distMCalc = dadosFinais?.distancia_final_m !== undefined && dadosFinais?.distancia_final_m !== null
            ? Math.round(Number(dadosFinais.distancia_final_m))
            : (distKmCalc ? Math.round(distKmCalc * 1000) : Math.max(distGpsCalc, distObdCalc));
          const encerradoEmCalc = dadosFinais?.encerrado_em || dadosFinais?.finalizado_em || agoraIso;

          const tempoParadoSeg = dadosFinais?.tempo_parado_minutos ? Math.round(Number(dadosFinais.tempo_parado_minutos) * 60) : 0;
          const duracaoSeg = dadosFinais?.duracao_minutos ? Math.round(Number(dadosFinais.duracao_minutos) * 60) : 0;
          const tempoMovSeg = Math.max(0, duracaoSeg - tempoParadoSeg);
          const consumoKml = Number(dadosFinais?.consumo_medio_kml || 0);
          const consumoEst = consumoKml > 0 && distKmCalc > 0 ? Number((distKmCalc / consumoKml).toFixed(2)) : null;
          const odoFimVal = dadosFinais?.hodometro_final ?? dadosFinais?.km_final;

          const updateFechTurno: Record<string, any> = {
            status_sessao: 'ENCERRADA',
            encerrado_em: encerradoEmCalc,
            distancia_gps_m: distGpsCalc,
            distancia_obd_m: distObdCalc,
            distancia_final_m: distMCalc,
            distancia_total_km: distKmCalc,
            tempo_movimento_segundos: tempoMovSeg,
            tempo_parado_segundos: tempoParadoSeg,
            qualidade_medicao: dadosFinais?.qualidade_medicao || 'PADRAO_GPS',
            dados_fechamento: montarDadosFechamentoSessao(dadosFinais as any)
          };
          if (odoFimVal !== undefined && odoFimVal !== null && !isNaN(Number(odoFimVal))) {
            updateFechTurno.hodometro_final = Number(odoFimVal);
          }
          if (consumoEst !== null) {
            updateFechTurno.consumo_combustivel_estimado = consumoEst;
          }

          const { error: errTurnoSess } = await supabase
            .from('sessoes_viatura')
            .update(updateFechTurno)
            .eq('id', String(targetSessaoId));
          if (errTurnoSess) {
            console.error('[Supabase] Erro em encerrarTurnoCondutor (sessoes_viatura):', errTurnoSess);
          }
        }

        await supabase.from('veiculos').update({
          status_operacional: 'disponivel',
          em_viagem: false,
          motorista_id: null,
          ultima_ignicao: 0,
          ultima_velocidade: 0,
          ultimo_rpm: 0,
          atualizado_em: agoraIso,
          ultima_atualizacao: agoraIso
        }).eq('id', String(veiculoId));
      } catch (e) {
        console.warn('[Supabase] Erro ao atualizar status veiculo ao encerrar turno:', e);
      }
      return true;
    };

    await dbRouter.executeWrite(d1Encerramento, supabaseEncerramento);

    localDb.finalizarTurno(veiculoId);
    if (sAtiva) {
      localDb.encerrarSessaoViatura(sAtiva.id, {
        ...dadosFinais,
        status: 'finalizado',
        finalizado_em: new Date().toISOString()
      });
    }

    return true;
  }

  /**
   * Compara a senha digitada com a senha/hash gravada no Supabase/Cache.
   * Suporta texto plano ou hash SHA-256 (hexadecimal).
   */
  private async compararSenha(senhaDigitada: string, senhaHashOuTexto?: string): Promise<boolean> {
    if (!senhaHashOuTexto) return false;

    // 1. Comparação direta texto plano
    if (senhaDigitada === senhaHashOuTexto) {
      return true;
    }

    // 2. Comparação com hash SHA-256 (hexadecimal)
    try {
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        const encoder = new TextEncoder();
        const data = encoder.encode(senhaDigitada);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
        if (hashHex.toLowerCase() === senhaHashOuTexto.toLowerCase()) {
          return true;
        }
      }
    } catch (e) {
      console.warn('[SupabaseApiClient] Falha ao computar SHA-256:', e);
    }

    return false;
  }

  /**
   * Autenticação com Supabase Nativo ou Fallback Local.
   */
  public async autenticarUsuario(email: string, senhaDigitada: string): Promise<Usuario> {
    const emailLimpo = email.trim().toLowerCase();

    if (!emailLimpo || !senhaDigitada) {
      throw new Error('Credenciais inválidas');
    }

    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('usuarios')
          .select('*')
          .eq('email', emailLimpo)
          .maybeSingle();

        if (!error && data) {
          const hashGravado = data.senha_hash || data.senha;
          const senhaConfere = await this.compararSenha(senhaDigitada, hashGravado);
          if (!senhaConfere) {
            throw new Error('Credenciais inválidas');
          }

          const isSuper = Boolean(
            data.is_superadmin === 1 ||
            data.is_superadmin === true ||
            data.perfil === 'superadmin' ||
            data.perfil_id === 'perfil-master-01' ||
            data.perfil_id === 'perfil-super-admin' ||
            emailLimpo === 'mazenkaleq@gmail.com'
          );

          return {
            ...data,
            is_superadmin: isSuper ? 1 : 0,
            perfil: isSuper ? 'superadmin' : (data.perfil || 'gestor'),
            ativo: 1
          };
        }
      } catch (e: any) {
        if (e?.message === 'Credenciais inválidas') {
          throw e;
        }
        console.warn('[supabaseApi.autenticarUsuario] Falha ao consultar Supabase, tentando local:', e);
      }
    }

    const localUser = localDb.buscarUsuarioPorEmail(emailLimpo);
    if (localUser) {
      const hashGravado = localUser.senha_hash || localUser.senha;
      const senhaConfere = await this.compararSenha(senhaDigitada, hashGravado);
      if (senhaConfere) {
        return localUser;
      }
    }

    throw new Error('Credenciais inválidas');
  }

  /**
   * Validação de persistência de sessão (F5) com Supabase ou Fallback Local.
   */
  public async validarSessao(email: string): Promise<Usuario | null> {
    const emailLimpo = email.trim().toLowerCase();

    // 1. Tentar validar via Supabase Nativo
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('usuarios')
          .select('*')
          .eq('email', emailLimpo)
          .maybeSingle();

        if (!error && data) {
          const isSuper = Boolean(
            data.is_superadmin === 1 ||
            data.is_superadmin === true ||
            data.perfil === 'superadmin' ||
            data.perfil_id === 'perfil-master-01' ||
            data.perfil_id === 'perfil-super-admin' ||
            emailLimpo === 'mazenkaleq@gmail.com'
          );

          return {
            ...data,
            is_superadmin: isSuper ? 1 : 0,
            perfil: isSuper ? 'superadmin' : (data.perfil || 'gestor'),
            ativo: 1
          };
        }
      } catch (e) {
      console.warn('[supabaseApi.validarSessao] Falha ao consultar Supabase, tentando local:', e);
    }
  }

  // 2. Fallback localDb
  const localUser = localDb.buscarUsuarioPorEmail(emailLimpo);
  if (localUser) {
    return localUser;
  }

  return null;
}
}

export const supabaseApi = SupabaseApiClient.getInstance();
export const enviarPosicaoReal = (dados: Parameters<typeof supabaseApi.enviarPosicaoReal>[0]) => supabaseApi.enviarPosicaoReal(dados);
export const enviarTelemetriaPosicao = (dados: Parameters<typeof supabaseApi.enviarTelemetriaPosicao>[0]) => supabaseApi.enviarTelemetriaPosicao(dados);
export const encerrarTurnoCondutor = (
  veiculoId: string | number,
  motoristaId?: string | number | null,
  dadosFinais?: Partial<SessaoViatura>
) => supabaseApi.encerrarTurnoCondutor(veiculoId, motoristaId, dadosFinais);
export const limparHistoricoPosicoes = (params: Parameters<typeof supabaseApi.limparHistoricoPosicoes>[0]) => supabaseApi.limparHistoricoPosicoes(params);
export const limparHistoricoTelemetria = (params: Parameters<typeof supabaseApi.limparHistoricoTelemetriaDualEngine>[0]) => supabaseApi.limparHistoricoTelemetriaDualEngine(params);
export const limparHistoricoTelemetriaDualEngine = limparHistoricoTelemetria;
