import { create } from 'zustand';
import { 
  Veiculo, 
  EventoAlerta, 
  PerfilAcesso, 
  PerfilPermissaoModulo, 
  Usuario,
  Tenant,
  UnidadeDepartamento,
  ModuloChave,
  AcaoPermissao,
  PontoOfflineFila,
  StatusOperacionalVeiculo,
  Motorista,
  DispositivoRastreador,
  TipoFonteRastreamento
} from '../types';
import { d1Api } from '../services/d1Api';
import { gpsTrackerService, getOrCreateDeviceUuid } from '../services/gpsTrackerService';
import { telemetriaService } from '../services/telemetriaService';

interface AppState {
  // Tenant & Hierarquia Multi-Perfil
  tenantAtual: Tenant | null;
  tenantAtivo: Tenant | null; // Alias dinâmico para tenantAtual
  tenantAtivoId: string;
  tenantsDisponiveis: Tenant[];
  departamentos: UnidadeDepartamento[];
  departamentoSelecionadoId: string | number | null; // null = Todas as Secretarias/Departamentos

  // Autenticação & Perfil Ativo
  usuarioAtual: Usuario | null;
  perfis: PerfilAcesso[];
  perfilAtivoId: string | number;
  permissoesAtivas: PerfilPermissaoModulo[];
  carregandoPermissoes: boolean;

  // Frota & Telemetria em Tempo Real
  veiculos: Veiculo[];
  veiculoSelecionadoId: string | number | null;
  alertas: EventoAlerta[];
  motoristas: Motorista[];
  dispositivos: DispositivoRastreador[];
  carregandoDados: boolean;

  // Telão CCO & Visualização
  modoTelao: boolean;
  camadaMapa: 'dark' | 'satellite' | 'streets';

  veiculoEmConducaoId: string | number | null;

  // Ações
  inicializar: () => Promise<void>;
  login: (usuario: Usuario) => Promise<void>;
  logout: () => void;
  setTenantAtivo: (tenant: Tenant) => void;
  setTenantAtivoId: (tenantId: string | number) => void;
  recarregarDadosDoTenant: (tenantId: string | number) => Promise<void>;
  trocarTenant: (tenantId: string | number) => Promise<void>;
  setDepartamentoSelecionadoId: (departamentoId: string | number | null) => Promise<void>;
  setPerfilAtivoId: (perfilId: string | number) => Promise<void>;
  recarregarPermissoes: () => Promise<void>;
  selecionarVeiculo: (veiculoId: string | number | null) => void;
  toggleModoTelao: (forceState?: boolean) => void;
  setCamadaMapa: (camada: 'dark' | 'satellite' | 'streets') => void;
  reconhecerAlerta: (alertaId: string | number) => Promise<boolean>;
  atualizarTelemetriaSimulada: () => void;
  atualizarPosicaoVeiculo: (ponto: PontoOfflineFila) => void;
  setVeiculos: (veiculos: Veiculo[]) => void;
  assumirViatura: (veiculoId: string | number, motoristaId?: string | number, motoristaNome?: string, tipoFonte?: TipoFonteRastreamento, nomeBluetooth?: string) => Promise<{ success: boolean; error?: string }>;
  finalizarTurno: (veiculoId: string | number) => Promise<boolean>;
  salvarVeiculo: (veiculo: Veiculo) => Promise<void>;
  excluirVeiculo: (id: string | number) => Promise<boolean>;
  excluirDepartamento: (id: string | number) => Promise<boolean>;
  excluirMotorista: (id: string | number) => Promise<boolean>;
  usuarios: Usuario[];
  recarregarDepartamentos: () => Promise<void>;
  recarregarVeiculos: () => Promise<void>;
  recarregarTenants: () => Promise<void>;
  carregarUsuarios: (tenantId?: string | number) => Promise<void>;
  salvarUsuario: (dados: any) => Promise<Usuario>;
  editarUsuario: (id: string | number, dados: any) => Promise<boolean>;
  excluirUsuario: (id: string | number) => Promise<boolean>;
  editarTenant: (id: string | number, dados: any) => Promise<Tenant>;
  excluirTenant: (id: string | number) => Promise<boolean>;
  carregarPerfis: (tenantId?: string | number) => Promise<void>;
  criarPerfil: (nome_perfil: string, descricao: string) => Promise<PerfilAcesso>;
}

export const useStore = create<AppState>((set, get) => ({
  tenantAtual: null,
  tenantAtivo: null,
  tenantAtivoId: '',
  tenantsDisponiveis: [],
  departamentos: [],
  departamentoSelecionadoId: null,

  usuarioAtual: null,
  perfis: [],
  perfilAtivoId: 'perfil-master-01',
  permissoesAtivas: [],
  carregandoPermissoes: false,

  veiculos: [],
  veiculoSelecionadoId: null,
  alertas: [],
  motoristas: [],
  dispositivos: [],
  usuarios: [],
  carregandoDados: true,

  modoTelao: false,
  camadaMapa: 'dark',
  veiculoEmConducaoId: null,

  login: async (usuario: Usuario) => {
    set({ carregandoDados: true });
    try {
      localStorage.setItem('frotas360_user', JSON.stringify(usuario));
      localStorage.setItem('frotas360_usuario', JSON.stringify(usuario));
      localStorage.setItem('frotas360_token', `token_${usuario.id}_${Date.now()}`);

      const isSuper = Boolean(
        usuario.is_superadmin === 1 ||
        usuario.is_superadmin === true ||
        usuario.perfil === 'superadmin' ||
        usuario.perfil_id === 'perfil-master-01' ||
        usuario.email?.toLowerCase() === 'mazenkaleq@gmail.com'
      );

      const todosTenants = await d1Api.getTenants();
      const tenantsDisponiveis = isSuper 
        ? todosTenants 
        : todosTenants.filter(t => String(t.id) === String(usuario.tenant_id));

      const tenantPadrao = isSuper
        ? (tenantsDisponiveis[0] || await d1Api.getTenantAtivo())
        : (tenantsDisponiveis.find(t => String(t.id) === String(usuario.tenant_id)) || tenantsDisponiveis[0] || await d1Api.getTenantAtivo());
      const tid = String(tenantPadrao?.id || 'tenant-pmcv');
      const tenantAtual = d1Api.trocarTenant(tid, tenantPadrao);

      const [departamentos, perfis, veiculos, alertas, motoristas, dispositivos, usuarios] = await Promise.all([
        d1Api.getDepartamentos(tid),
        d1Api.getPerfis(),
        d1Api.getVeiculos(null, tid),
        d1Api.getAlertas(tid),
        d1Api.getMotoristas(tid),
        d1Api.getDispositivos(tid),
        d1Api.getUsuarios(tid)
      ]);

      const perfilObj = perfis.find(p =>
        String(p.id) === String(usuario.perfil_id) ||
        String(p.id) === String(usuario.perfil) ||
        p.nome_perfil.toLowerCase() === String(usuario.perfil || '').toLowerCase()
      );
      const perfilAtivoId = isSuper 
        ? (perfis.find(p => Boolean(p.is_superadmin) || p.nome_perfil.toLowerCase().includes('super'))?.id || 'perfil-super-admin')
        : (perfilObj?.id || usuario.perfil_id || perfis[0]?.id || 'perfil-super-admin');
      const perfilAtivoObj = perfis.find(p => String(p.id) === String(perfilAtivoId));
      const tidPerfil = perfilAtivoObj?.tenant_id || tid;
      const permissoesAtivas = await d1Api.getPermissoesPorPerfil(perfilAtivoId, tidPerfil);

      set({
        usuarioAtual: usuario,
        tenantAtual,
        tenantAtivo: tenantAtual,
        tenantAtivoId: tid,
        tenantsDisponiveis,
        departamentos: departamentos || [],
        motoristas: motoristas || [],
        dispositivos: dispositivos || [],
        usuarios: usuarios || [],
        perfis,
        perfilAtivoId,
        permissoesAtivas,
        veiculos: veiculos || [],
        alertas: alertas || [],
        veiculoSelecionadoId: veiculos?.[0]?.id || null,
        carregandoDados: false
      });
    } catch (err) {
      console.error('[useStore] Erro ao realizar login:', err);
      set({ carregandoDados: false });
    }
  },

  logout: () => {
    localStorage.removeItem('frotas360_user');
    localStorage.removeItem('frotas360_usuario');
    localStorage.removeItem('frotas360_token');
    set({
      usuarioAtual: null,
      carregandoDados: false
    });
  },

  inicializar: async () => {
    try {
      set({ carregandoDados: true });

      // 1. Restaurar sessão persistida do localStorage com validação D1
      const storedUserRaw = localStorage.getItem('frotas360_user') || localStorage.getItem('frotas360_usuario');
      let usuarioLogado: Usuario | null = null;

      if (storedUserRaw) {
        try {
          const parsed = JSON.parse(storedUserRaw);
          if (parsed?.email) {
            const validado = await d1Api.validarSessao(parsed.email);
            if (validado) {
              usuarioLogado = validado;
            } else {
              localStorage.removeItem('frotas360_user');
              localStorage.removeItem('frotas360_usuario');
              localStorage.removeItem('frotas360_token');
              usuarioLogado = null;
            }
          }
        } catch (e) {
          console.warn('[useStore] Falha ao ler sessão persistida:', e);
          usuarioLogado = null;
        }
      }

      // Se não há usuário autenticado e validado no D1, encerra inicialização e exibe Login
      if (!usuarioLogado) {
        set({
          usuarioAtual: null,
          carregandoDados: false
        });
        return;
      }

      const isSuper = Boolean(
        usuarioLogado?.is_superadmin === 1 ||
        usuarioLogado?.is_superadmin === true ||
        usuarioLogado?.perfil === 'superadmin' ||
        usuarioLogado?.perfil_id === 'perfil-master-01' ||
        usuarioLogado?.email?.toLowerCase() === 'mazenkaleq@gmail.com'
      );

      const [todosTenants, perfis] = await Promise.all([
        d1Api.getTenants(),
        d1Api.getPerfis()
      ]);

      const tenantsDisponiveis = isSuper
        ? todosTenants
        : todosTenants.filter(t => String(t.id) === String(usuarioLogado?.tenant_id));

      let tenantAtual: Tenant;
      const storedActiveTenantId = localStorage.getItem('frotas360_tenant_ativo_id');
      if (storedActiveTenantId === 'tenant-demo-01' || storedActiveTenantId === 'tenant-master') {
        localStorage.removeItem('frotas360_tenant_ativo_id');
      }

      if (isSuper) {
        if (storedActiveTenantId && storedActiveTenantId !== 'tenant-demo-01' && storedActiveTenantId !== 'tenant-master' && tenantsDisponiveis.some(t => String(t.id) === String(storedActiveTenantId))) {
          tenantAtual = tenantsDisponiveis.find(t => String(t.id) === String(storedActiveTenantId))!;
        } else {
          tenantAtual = tenantsDisponiveis[0] || await d1Api.getTenantAtivo();
        }
      } else if (usuarioLogado?.tenant_id) {
        tenantAtual = tenantsDisponiveis.find(t => String(t.id) === String(usuarioLogado?.tenant_id)) || tenantsDisponiveis[0] || await d1Api.getTenantAtivo();
      } else {
        tenantAtual = tenantsDisponiveis[0] || await d1Api.getTenantAtivo();
      }

      if (!tenantAtual) {
        tenantAtual = await d1Api.getTenantAtivo();
      }

      const tid = String(tenantAtual?.id || 'tenant-pmcv');
      d1Api.trocarTenant(tid, tenantAtual);

      const [departamentos, veiculos, alertas, motoristas, dispositivos, usuarios] = await Promise.all([
        d1Api.getDepartamentos(tid),
        d1Api.getVeiculos(null, tid),
        d1Api.getAlertas(tid),
        d1Api.getMotoristas(tid),
        d1Api.getDispositivos(tid),
        d1Api.getUsuarios(tid)
      ]);

      const perfilObj = perfis.find(p =>
        String(p.id) === String(usuarioLogado?.perfil_id) ||
        String(p.id) === String(usuarioLogado?.perfil) ||
        p.nome_perfil.toLowerCase() === String(usuarioLogado?.perfil || '').toLowerCase()
      );
      const perfilPadrao = isSuper
        ? (perfis.find(p => Boolean(p.is_superadmin) || p.nome_perfil.toLowerCase().includes('super'))?.id || 'perfil-super-admin')
        : (perfilObj?.id || usuarioLogado?.perfil_id || perfis[0]?.id || 'perfil-super-admin');

      const perfilPadraoObj = perfis.find(p => String(p.id) === String(perfilPadrao));
      const tidPerfilPadrao = perfilPadraoObj?.tenant_id || tid;
      const permissoes = await d1Api.getPermissoesPorPerfil(perfilPadrao, tidPerfilPadrao);

      // Registra callback do rastreador GPS Mobile para atualização em tempo real
      gpsTrackerService.setOnPositionUpdateCallback((ponto: PontoOfflineFila) => {
        get().atualizarPosicaoVeiculo(ponto);
      });

      set({
        tenantAtual,
        tenantAtivo: tenantAtual,
        tenantAtivoId: tid,
        tenantsDisponiveis,
        departamentos: departamentos || [],
        motoristas: motoristas || [],
        dispositivos: dispositivos || [],
        usuarios: usuarios || [],
        departamentoSelecionadoId: null,
        usuarioAtual: usuarioLogado,
        perfis,
        perfilAtivoId: perfilPadrao,
        permissoesAtivas: permissoes,
        veiculos: veiculos || [],
        alertas: alertas || [],
        veiculoSelecionadoId: veiculos?.[0]?.id || null,
        carregandoDados: false
      });
    } catch (err) {
      console.error('[useStore] Erro ao inicializar estado:', err);
      set({ carregandoDados: false });
    }
  },

  setTenantAtivo: (tenant: Tenant) => {
    const tid = String(tenant.id);
    localStorage.setItem('frotas360_tenant_ativo_id', tid);
    d1Api.trocarTenant(tid, tenant);
    set({
      tenantAtual: tenant,
      tenantAtivo: tenant,
      tenantAtivoId: tid
    });
  },

  setTenantAtivoId: (tenantId: string | number) => {
    const tid = String(tenantId);
    localStorage.setItem('frotas360_tenant_ativo_id', tid);
    const encontrado = get().tenantsDisponiveis.find(t => String(t.id) === tid);
    if (encontrado) {
      d1Api.trocarTenant(tid, encontrado);
      set({
        tenantAtual: encontrado,
        tenantAtivo: encontrado,
        tenantAtivoId: tid
      });
    } else {
      set({ tenantAtivoId: tid });
    }
  },

  recarregarDadosDoTenant: async (tenantId: string | number) => {
    const tid = String(tenantId);
    set({ carregandoDados: true });
    try {
      const [departamentos, veiculos, alertas, motoristas, dispositivos, usuarios] = await Promise.all([
        d1Api.getDepartamentos(tid),
        d1Api.getVeiculos(null, tid),
        d1Api.getAlertas(tid),
        d1Api.getMotoristas(tid),
        d1Api.getDispositivos(tid),
        d1Api.getUsuarios(tid)
      ]);

      set({
        departamentos: departamentos || [],
        motoristas: motoristas || [],
        dispositivos: dispositivos || [],
        usuarios: usuarios || [],
        departamentoSelecionadoId: null,
        veiculos: veiculos || [],
        alertas: alertas || [],
        veiculoSelecionadoId: veiculos?.[0]?.id || null,
        carregandoDados: false
      });
    } catch (err) {
      console.error('[useStore] Erro ao recarregar dados do tenant:', err);
      set({ carregandoDados: false });
    }
  },

  trocarTenant: async (tenantId: string | number) => {
    const { usuarioAtual, tenantsDisponiveis } = get();
    const isSuper = Boolean(
      usuarioAtual?.perfil === 'superadmin' ||
      usuarioAtual?.is_superadmin === 1 ||
      usuarioAtual?.is_superadmin === true ||
      usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com'
    );
    // Operadores comuns não podem alternar para outros tenants
    if (!isSuper) {
      console.warn('[Security] Tentativa de troca de tenant por usuário comum bloqueada.');
      return;
    }

    const tid = String(tenantId);
    const encontrado = tenantsDisponiveis.find(t => String(t.id) === tid);
    const tenantObj = encontrado || d1Api.trocarTenant(tid);
    get().setTenantAtivo(tenantObj);
    await get().recarregarDadosDoTenant(tid);
  },

  setDepartamentoSelecionadoId: async (departamentoId: string | number | null) => {
    set({ departamentoSelecionadoId: departamentoId, carregandoDados: true });
    try {
      const tid = get().tenantAtivoId || get().tenantAtual?.id;
      const veiculos = await d1Api.getVeiculos(departamentoId, tid);
      set({
        veiculos: veiculos || [],
        veiculoSelecionadoId: veiculos?.[0]?.id || null,
        carregandoDados: false
      });
    } catch (err) {
      console.error('[useStore] Erro ao filtrar por departamento:', err);
      set({ carregandoDados: false });
    }
  },

  setPerfilAtivoId: async (perfilId: string | number) => {
    const { usuarioAtual } = get();
    const isSuper = Boolean(
      usuarioAtual?.perfil === 'superadmin' ||
      usuarioAtual?.is_superadmin === 1 ||
      usuarioAtual?.is_superadmin === true ||
      usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com'
    );
    // Operadores comuns NUNCA podem alterar seu perfil ativo (Prevenção de Privilege Escalation)
    if (!isSuper) {
      console.warn('[Security] Tentativa não autorizada de troca de perfil bloqueada.');
      return;
    }

    set({ perfilAtivoId: perfilId, carregandoPermissoes: true });
    try {
      const { perfis, tenantAtivoId } = get();
      const perfilObj = (perfis || []).find(p => String(p?.id) === String(perfilId));
      const tid = perfilObj?.tenant_id || tenantAtivoId;
      const permissoes = await d1Api.getPermissoesPorPerfil(perfilId, tid);
      set({ permissoesAtivas: permissoes, carregandoPermissoes: false });
    } catch (err) {
      console.error('[useStore] Erro ao carregar permissões do perfil:', err);
      set({ carregandoPermissoes: false });
    }
  },

  recarregarPermissoes: async () => {
    const { perfilAtivoId, perfis, tenantAtivoId } = get();
    const perfilObj = (perfis || []).find(p => String(p?.id) === String(perfilAtivoId));
    const tid = perfilObj?.tenant_id || tenantAtivoId;
    const permissoes = await d1Api.getPermissoesPorPerfil(perfilAtivoId, tid);
    set({ permissoesAtivas: permissoes });
  },

  selecionarVeiculo: (veiculoId: string | number | null) => {
    set({ veiculoSelecionadoId: veiculoId });
  },

  toggleModoTelao: (forceState?: boolean) => {
    set(state => {
      const novoModo = forceState !== undefined ? forceState : !state.modoTelao;
      if (novoModo && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else if (!novoModo && document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      return { modoTelao: novoModo };
    });
  },

  setCamadaMapa: (camada: 'dark' | 'satellite' | 'streets') => {
    set({ camadaMapa: camada });
  },

  reconhecerAlerta: async (alertaId: string | number) => {
    const usuarioNome = get().usuarioAtual?.nome || 'Mazen Adib Nafi (Superadmin)';
    const ok = await d1Api.reconhecerAlerta(alertaId, usuarioNome);
    if (ok) {
      const tid = get().tenantAtivoId || get().tenantAtual?.id;
      const alertas = await d1Api.getAlertas(tid);
      set({ alertas });
    }
    return ok;
  },

  assumirViatura: async (veiculoId, motoristaId, motoristaNome, tipoFonte, nomeBluetooth) => {
    try {
      const { usuarioAtual, veiculos } = get();
      const veiculo = veiculos.find(v => String(v.id) === String(veiculoId));
      if (!veiculo) return { success: false, error: 'Veículo não encontrado.' };

      const mId = motoristaId || usuarioAtual?.id || 'mot-default';
      const mNome = motoristaNome || usuarioAtual?.nome || 'Condutor Credenciado';
      const deviceUuid = getOrCreateDeviceUuid();
      const tFonte = tipoFonte || veiculo.tipo_fonte_rastreamento || 'celular';
      const btNome = nomeBluetooth || veiculo.nome_bluetooth || 'OBDII';

      // 1. Inicia rastreamento no GPS / Bluetooth Service
      const resGps = await gpsTrackerService.startTracking(veiculoId, {
        motoristaId: mId,
        motoristaNome: mNome,
        deviceUuid,
        tipoFonte: tFonte,
        nomeBluetooth: btNome
      });

      if (!resGps.success && resGps.error) {
        console.warn('[useStore] Aviso ao iniciar GPS na condução:', resGps.error);
      }

      // 2. Persiste estado de assunção da viatura no D1/local
      await d1Api.assumirViatura(veiculoId, mId, mNome, deviceUuid);

      // 3. Atualiza estado em memória
      const novosVeiculos = get().veiculos.map(v => {
        if (String(v.id) === String(veiculoId)) {
          return {
            ...v,
            motorista_id: mId,
            motorista_ativo_id: mId,
            motorista_ativo_nome: mNome,
            device_uuid_ativo: deviceUuid,
            turno_iniciado_em: new Date().toISOString(),
            status_operacional: 'em_transito' as any,
            ultima_ignicao: 1,
            fonte_dado: (tFonte === 'obd_bluetooth' ? 'obd_bluetooth' : (tFonte === 'celular' ? 'celular' : 'obd2')) as any
          };
        }
        return v;
      });

      set({
        veiculos: novosVeiculos,
        veiculoEmConducaoId: veiculoId,
        veiculoSelecionadoId: veiculoId
      });

      return { success: true };
    } catch (err: any) {
      console.error('[useStore] Erro ao assumir viatura:', err);
      return { success: false, error: err.message || 'Erro ao assumir viatura' };
    }
  },

  finalizarTurno: async (veiculoId) => {
    try {
      gpsTrackerService.stopTracking();
      await d1Api.finalizarTurno(veiculoId);

      const novosVeiculos = get().veiculos.map(v => {
        if (String(v.id) === String(veiculoId)) {
          return {
            ...v,
            motorista_ativo_id: null,
            motorista_ativo_nome: null,
            device_uuid_ativo: null,
            turno_iniciado_em: null,
            status_operacional: 'desligado' as any,
            ultima_ignicao: 0,
            ultima_velocidade: 0
          };
        }
        return v;
      });

      set({
        veiculos: novosVeiculos,
        veiculoEmConducaoId: null
      });

      return true;
    } catch (err) {
      console.error('[useStore] Erro ao finalizar turno:', err);
      return false;
    }
  },

  salvarVeiculo: async (veiculo: Veiculo) => {
    const tid = String(get().tenantAtivoId || get().tenantAtual?.id || '');
    await d1Api.salvarVeiculo({ ...veiculo, tenant_id: tid });
    const { departamentoSelecionadoId } = get();
    const veiculos = await d1Api.getVeiculos(departamentoSelecionadoId, tid);
    set({ veiculos: veiculos || [] });
  },

  excluirVeiculo: async (id: string | number) => {
    try {
      await d1Api.excluirVeiculo(id);
      const { departamentoSelecionadoId, veiculoSelecionadoId, tenantAtivoId, tenantAtual } = get();
      const tid = tenantAtivoId || tenantAtual?.id;
      const veiculos = await d1Api.getVeiculos(departamentoSelecionadoId, tid);
      set({ 
        veiculos: veiculos || [],
        veiculoSelecionadoId: String(veiculoSelecionadoId) === String(id) ? (veiculos?.[0]?.id || null) : veiculoSelecionadoId
      });
      return true;
    } catch (e) {
      console.error('[useStore] Erro ao excluir veículo:', e);
      throw e;
    }
  },

  excluirDepartamento: async (id: string | number) => {
    try {
      await d1Api.excluirDepartamento(id);
      const tid = get().tenantAtivoId || get().tenantAtual?.id;
      const departamentos = await d1Api.getDepartamentos(tid);
      set({ departamentos: departamentos || [] });
      return true;
    } catch (e) {
      console.error('[useStore] Erro ao excluir departamento:', e);
      throw e;
    }
  },

  excluirMotorista: async (id: string | number) => {
    try {
      await d1Api.excluirMotorista(id);
      const tid = get().tenantAtivoId || get().tenantAtual?.id;
      const motoristas = await d1Api.getMotoristas(tid);
      set({ motoristas: motoristas || [] });
      return true;
    } catch (e) {
      console.error('[useStore] Erro ao excluir motorista:', e);
      throw e;
    }
  },

  recarregarDepartamentos: async () => {
    const tid = get().tenantAtivoId || get().tenantAtual?.id;
    const departamentos = await d1Api.getDepartamentos(tid);
    set({ departamentos: departamentos || [] });
  },

  recarregarVeiculos: async () => {
    const { departamentoSelecionadoId, tenantAtivoId, tenantAtual } = get();
    const tid = tenantAtivoId || tenantAtual?.id;
    const veiculos = await d1Api.getVeiculos(departamentoSelecionadoId, tid);
    set({ veiculos: veiculos || [] });
  },

  atualizarTelemetriaSimulada: () => {
    set(state => {
      const veiculosAtualizados = state.veiculos.map(v => {
        if (
          v.status_operacional !== 'em_transito' ||
          v.motorista_ativo_id ||
          v.tipo_fonte_rastreamento === 'celular' ||
          v.tipo_fonte_rastreamento === 'obd_bluetooth' ||
          v.dispositivo_id === 'celular'
        ) {
          return v;
        }

        const deltaLat = (Math.random() - 0.48) * 0.0006;
        const deltaLng = (Math.random() - 0.48) * 0.0006;
        
        const velDelta = (Math.random() - 0.5) * 2;
        const novaVel = Math.max(20, Math.min(125, +(v.ultima_velocidade + velDelta).toFixed(1)));
        const novoRpm = Math.round(1100 + (novaVel * 14) + (Math.random() * 40));
        
        let tempDelta = (Math.random() - 0.5) * 0.3;
        const baseTemp = v.ultima_temperatura_motor ?? 88.0;
        let novaTemp = +(baseTemp + tempDelta).toFixed(1);
        if (v.id === 'veic-02') {
          novaTemp = Math.max(103.5, Math.min(106.8, novaTemp));
        } else {
          novaTemp = Math.max(85.0, Math.min(91.5, novaTemp));
        }

        // Calcula consumo instantâneo dinâmico no deslocamento simulado
        const metricas = telemetriaService.calcularMetricas({
          velocidade_kmh: novaVel,
          rpm: novoRpm,
          temperatura_motor: novaTemp,
          nivel_combustivel_pct: v.ultimo_nivel_combustivel ?? 68,
          tensao_bateria_v: v.ultima_tensao_bateria ?? 14.1,
          tipo_combustivel: v.tipo_combustivel,
          ignicao: 1
        });

        return {
          ...v,
          ultima_latitude: +(v.ultima_latitude + deltaLat).toFixed(6),
          ultima_longitude: +(v.ultima_longitude + deltaLng).toFixed(6),
          ultima_velocidade: novaVel,
          ultimo_rpm: novoRpm,
          ultima_temperatura_motor: novaTemp,
          ultimo_nivel_combustivel: metricas.nivel_tanque_pct,
          ultimo_consumo_kml: metricas.km_l,
          ultimo_consumo_lh: metricas.consumo_lh,
          ultima_atualizacao: new Date().toLocaleTimeString('pt-BR')
        };
      });

      return { veiculos: veiculosAtualizados };
    });
  },

  /**
   * Atualização pontual vinda do GPS Mobile ou OBD2 sincronizado
   * REGRA CRÍTICA: NUNCA sobrescreve a posição em tempo real do veículo no mapa
   * com um ponto descarregado do passado se o veículo já tiver um ponto mais recente.
   */
  atualizarPosicaoVeiculo: (ponto: PontoOfflineFila) => {
    set(state => {
      const veiculoExistente = state.veiculos.find(v => String(v.id) === String(ponto.veiculo_id));
      if (!veiculoExistente) return state;

      const pontoTimestamp = new Date(ponto.capturado_em).getTime();
      const veiculoTimestamp = veiculoExistente.capturado_em 
        ? new Date(veiculoExistente.capturado_em).getTime() 
        : 0;

      // Se o ponto que acabou de chegar for anterior ao ponto mais recente já em tela, não sobrescreve a posição atual
      if (pontoTimestamp < veiculoTimestamp) {
        console.log(`[useStore] Ponto offline descartado para atualização em tempo real (ponto: ${ponto.capturado_em} < veículo: ${veiculoExistente.capturado_em})`);
        return state;
      }

      const statusOperacional: StatusOperacionalVeiculo = ponto.velocidade > 3
        ? 'em_transito'
        : (ponto.ignicao ? 'parado_ligado' : 'desligado');

      const metricas = telemetriaService.calcularMetricas({
        maf_gs: ponto.maf_gs,
        velocidade_kmh: ponto.velocidade,
        rpm: ponto.rpm ?? (ponto.velocidade > 0 ? 1800 : 700),
        temperatura_motor: ponto.temperatura_motor ?? 88.0,
        nivel_combustivel_pct: ponto.nivel_combustivel ?? veiculoExistente.ultimo_nivel_combustivel ?? 68,
        tensao_bateria_v: ponto.tensao_bateria ?? 14.1,
        tipo_combustivel: veiculoExistente.tipo_combustivel,
        ignicao: ponto.ignicao
      });

      const veiculosAtualizados = state.veiculos.map(v => {
        if (String(v.id) !== String(ponto.veiculo_id)) return v;

        return {
          ...v,
          ultima_latitude: ponto.latitude,
          ultima_longitude: ponto.longitude,
          ultima_velocidade: metricas.velocidade,
          ultimo_rumo: ponto.rumo || v.ultimo_rumo || 0,
          ultima_ignicao: ponto.ignicao !== undefined ? (ponto.ignicao ? 1 : 0) : v.ultima_ignicao,
          status_operacional: statusOperacional,
          fonte_dado: ponto.fonte_dado,
          precisao_gps: ponto.precisao,
          capturado_em: ponto.capturado_em,
          sincronizado_em: ponto.sincronizado_em || new Date().toISOString(),
          ultimo_rpm: metricas.rpm,
          ultima_temperatura_motor: metricas.temperatura_motor,
          ultimo_nivel_combustivel: metricas.nivel_tanque_pct,
          ultima_tensao_bateria: metricas.tensao_v,
          ultimo_consumo_kml: metricas.km_l,
          ultimo_consumo_lh: metricas.consumo_lh,
          ultima_atualizacao: new Date(ponto.capturado_em).toLocaleTimeString('pt-BR')
        };
      });

      return { veiculos: veiculosAtualizados };
    });
  },

  setVeiculos: (veiculosNovos: Veiculo[]) => {
    set({ veiculos: veiculosNovos });
  },

  recarregarTenants: async () => {
    try {
      const tenantsDisponiveis = await d1Api.getTenants();
      set({ tenantsDisponiveis });
    } catch (e) {
      console.warn('[useStore] Erro ao recarregar tenants:', e);
    }
  },

  editarTenant: async (id: string | number, dados: any) => {
    const atualizado = await d1Api.editarTenant(id, dados);
    const tenantsDisponiveis = await d1Api.getTenants();
    const state = get();
    const tenantAtual = String(state.tenantAtual?.id) === String(id) ? atualizado : state.tenantAtual;
    set({ tenantsDisponiveis, tenantAtual });
    return atualizado;
  },

  excluirTenant: async (id: string | number) => {
    const res = await d1Api.excluirTenant(id);
    if (res) {
      const tenantsDisponiveis = await d1Api.getTenants();
      const state = get();
      let tenantAtual = state.tenantAtual;
      if (String(tenantAtual?.id) === String(id)) {
        tenantAtual = tenantsDisponiveis[0] || null;
      }
      set({ tenantsDisponiveis, tenantAtual });
      return true;
    }
    return false;
  },

  salvarUsuario: async (dados: any) => {
    const tid = dados.tenant_id || get().tenantAtivoId || get().tenantAtual?.id;
    const novo = await d1Api.salvarUsuario({ ...dados, tenant_id: tid });
    const usuarios = await d1Api.getUsuarios(tid);
    set({ usuarios });
    return novo;
  },

  editarUsuario: async (id: string | number, dados: any) => {
    const ok = await d1Api.editarUsuario(id, dados);
    const tid = get().tenantAtivoId || get().tenantAtual?.id;
    const usuarios = await d1Api.getUsuarios(tid);
    set({ usuarios });
    return ok;
  },

  excluirUsuario: async (id: string | number) => {
    const ok = await d1Api.excluirUsuario(id);
    const tid = get().tenantAtivoId || get().tenantAtual?.id;
    const usuarios = await d1Api.getUsuarios(tid);
    set({ usuarios });
    return ok;
  },

  carregarUsuarios: async (tenantId?: string | number) => {
    const tid = tenantId || get().tenantAtivoId || get().tenantAtual?.id;
    if (tid) {
      const usuarios = await d1Api.getUsuarios(tid);
      set({ usuarios });
    }
  },

  carregarPerfis: async (tenantId?: string | number) => {
    const tid = tenantId || get().tenantAtivoId || get().tenantAtual?.id;
    const perfis = await d1Api.getPerfis(tid);
    set({ perfis: perfis || [] });
  },

  criarPerfil: async (nome_perfil: string, descricao: string) => {
    const tid = get().tenantAtivoId || get().tenantAtual?.id;
    const novo = await d1Api.criarPerfil(nome_perfil, descricao, tid);
    const perfis = await d1Api.getPerfis(tid);
    set({ perfis: perfis || [] });
    return novo;
  }
}));

const ALIAS_MAP: Record<string, string[]> = {
  painel_cco: ['painel_cco', 'dashboard_cco'],
  dashboard_cco: ['painel_cco', 'dashboard_cco'],
  veiculos: ['veiculos', 'gestao_veiculos'],
  gestao_veiculos: ['veiculos', 'gestao_veiculos'],
  secretarias: ['secretarias', 'departamentos'],
  motoristas: ['motoristas'],
  usuarios: ['usuarios'],
  tenants: ['tenants'],
  dispositivos: ['dispositivos', 'dispositivos_obd2'],
  dispositivos_obd2: ['dispositivos', 'dispositivos_obd2'],
  rotas: ['rotas', 'historico_rotas'],
  historico_rotas: ['rotas', 'historico_rotas'],
  alertas: ['alertas', 'central_alertas'],
  central_alertas: ['alertas', 'central_alertas'],
  parametrizacao: ['parametrizacao', 'parametrizacao_visual'],
  parametrizacao_visual: ['parametrizacao', 'parametrizacao_visual'],
  rbac: ['rbac', 'matriz_rbac'],
  matriz_rbac: ['rbac', 'matriz_rbac'],
};

export const checkPermission = (
  permissoes: PerfilPermissaoModulo[],
  modulo: ModuloChave,
  acao: AcaoPermissao
): boolean => {
  if (!permissoes || !Array.isArray(permissoes)) return false;
  const aliasKeys = ALIAS_MAP[modulo] || [modulo];
  const perm = permissoes.find(p => p && aliasKeys.includes(p.modulo_chave));
  if (!perm) return false;
  return Boolean(perm[acao]);
};
