import { supabase, isSupabaseConfigured } from './supabaseClient';
import { dbRouter } from './fleetDatabaseRouter';
import { supabaseApi } from './supabaseApi';

/**
 * Helper centralizado para resolver o tenant_id ativo de forma consistente em todo o ciclo de vida
 */
export function getTenantAtivoConsistente(tenantIdInformado?: string | number | null): string {
  if (tenantIdInformado && String(tenantIdInformado).trim() !== '') {
    return String(tenantIdInformado);
  }

  if (typeof localStorage !== 'undefined') {
    const salvoAtivo = localStorage.getItem('frotas360_tenant_ativo_id');
    if (salvoAtivo && salvoAtivo.trim() !== '') return salvoAtivo;

    const salvoCondutor = localStorage.getItem('frotas360_condutor_tenant_id');
    if (salvoCondutor && salvoCondutor.trim() !== '') return salvoCondutor;

    const salvoGeral = localStorage.getItem('frotas360_tenant_id');
    if (salvoGeral && salvoGeral.trim() !== '') return salvoGeral;

    const condutorJson = localStorage.getItem('condutor_auth');
    if (condutorJson) {
      try {
        const c = JSON.parse(condutorJson);
        if (c?.tenant_id) return String(c.tenant_id);
      } catch (e) {}
    }

    const userJson = localStorage.getItem('frotas360_user') || localStorage.getItem('frotas360_usuario');
    if (userJson) {
      try {
        const u = JSON.parse(userJson);
        if (u?.tenant_id) return String(u.tenant_id);
      } catch (e) {}
    }
  }

  try {
    const apiTenant = supabaseApi.getTenantAtivoId();
    if (apiTenant && String(apiTenant).trim() !== '') return String(apiTenant);
  } catch (e) {}

  return 'tenant-pmcv';
}

/**
 * Motor de Cálculo de Telemetria Avançada: Consumo de Combustível & Saúde do Motor no CCO
 * - Converte leituras dos PIDs do OBD2 (Bluetooth ELM327 e OBD2 4G) em métricas de consumo instantâneo
 * - Suporta PIDs:
 *   - 0110: MAF (Fluxo de Ar em g/s)
 *   - 010D: Velocidade do Veículo (km/h)
 *   - 010C: RPM do Motor
 *   - 0105: Temperatura do Líquido de Arrefecimento (°C)
 *   - 012F: Nível do Tanque de Combustível (%)
 *   - ATRV / 0142: Tensão da Bateria (V)
 */

export interface TelemetriaPidsInput {
  maf_gs?: number | null; // PID 0110 (g/s)
  velocidade_kmh?: number | null; // PID 010D (km/h)
  rpm?: number | null; // PID 010C (rpm)
  temperatura_motor?: number | null; // PID 0105 (°C)
  nivel_combustivel_pct?: number | null; // PID 012F (%)
  tensao_bateria_v?: number | null; // ATRV / 0142 (V)
  tipo_combustivel?: string | null; // 'gasolina' | 'etanol' | 'diesel' | 'flex'
  ignicao?: boolean | number | null;
}

export interface MetricasConsumoECU {
  consumo_lh: number; // Litros por hora (ex: 1.1)
  km_l: number; // km/L (ex: 12.4, limitado entre 0 e 35)
  texto_consumo: string; // "12.4 km/L" em trânsito ou "1.1 L/h - Parado Ligado"
  nivel_tanque_pct: number; // Porcentagem do tanque (0 - 100%)
  temperatura_motor: number; // °C
  temperatura_status: 'normal' | 'alerta' | 'critico'; // Verde <=95°C | Amarelo 96-105°C | Vermelho >105°C
  tensao_v: number; // Volts (ex: 14.1)
  rpm: number;
  velocidade: number;
}

// Parâmetros estequiométricos e densidade química por combustível
const PROPRIEDADES_COMBUSTIVEL: Record<string, { razaoEstequiometrica: number; densidadeGPorL: number }> = {
  gasolina: { razaoEstequiometrica: 14.7, densidadeGPorL: 745 },
  etanol: { razaoEstequiometrica: 9.0, densidadeGPorL: 789 },
  diesel: { razaoEstequiometrica: 14.5, densidadeGPorL: 835 },
  flex: { razaoEstequiometrica: 13.2, densidadeGPorL: 760 }
};

// Cache em memória de sessoes_viatura já confirmadas no Supabase nesta execução (evita round-trips repetidos)
const sessoesViaturaConfirmadasSet = new Set<string>();

export const STATUS_SESSAO_ATIVOS_COMPAT = ['ATIVA', 'ativa', 'em_andamento', 'ativo', 'aberta'];

function registrarSessaoConfirmadaCache(sessaoId: string): void {
  sessoesViaturaConfirmadasSet.add(sessaoId);
  if (sessoesViaturaConfirmadasSet.size > 500) {
    const first = sessoesViaturaConfirmadasSet.values().next().value;
    if (first) sessoesViaturaConfirmadasSet.delete(first);
  }
}

export function invalidarSessaoConfirmadaCache(sessaoId: string): void {
  sessoesViaturaConfirmadasSet.delete(sessaoId);
}

/**
 * Monta payload 100% aderente às colunas reais de public.sessoes_viatura no Supabase
 * (nunca envia colunas legadas inexistentes como status, finalizado_em, km_inicial, km_final ou distancia_km,
 * evitando HTTP 400 PGRST204). Metadados extras e resumo de ECU são consolidados em dados_fechamento (JSONB).
 */
export function montarDadosFechamentoSessao(dados?: Record<string, any> | null): Record<string, any> {
  if (!dados || typeof dados !== 'object') return {};
  const existente = (dados.dados_fechamento && typeof dados.dados_fechamento === 'object')
    ? dados.dados_fechamento
    : {};
  const resumo: Record<string, any> = { ...existente };

  const copiarSeDefinido = (chave: string, valor: any) => {
    if (valor !== undefined && valor !== null && valor !== '') {
      resumo[chave] = valor;
    }
  };

  copiarSeDefinido('origem_nome', dados.origem_nome ?? dados.origemNome);
  copiarSeDefinido('origem_lat', dados.origem_lat ?? dados.origemLat);
  copiarSeDefinido('origem_lng', dados.origem_lng ?? dados.origemLng);
  copiarSeDefinido('destino_nome', dados.destino_nome ?? dados.destinoNome);
  copiarSeDefinido('destino_lat', dados.destino_lat ?? dados.destinoLat);
  copiarSeDefinido('destino_lng', dados.destino_lng ?? dados.destinoLng);
  copiarSeDefinido('duracao_minutos', dados.duracao_minutos);
  copiarSeDefinido('tempo_parado_minutos', dados.tempo_parado_minutos);
  copiarSeDefinido('velocidade_maxima', dados.velocidade_maxima);
  copiarSeDefinido('consumo_medio_kml', dados.consumo_medio_kml);
  copiarSeDefinido('temp_motor_max', dados.temp_motor_max);
  copiarSeDefinido('rpm_maximo', dados.rpm_maximo);
  copiarSeDefinido('rpm_medio', dados.rpm_medio);
  copiarSeDefinido('tensao_bateria_min', dados.tensao_bateria_min);
  copiarSeDefinido('tensao_bateria_media', dados.tensao_bateria_media);
  copiarSeDefinido('alerta_superaquecimento', dados.alerta_superaquecimento);
  copiarSeDefinido('trajeto_polilinha', dados.trajeto_polilinha);
  copiarSeDefinido('device_uuid', dados.device_uuid ?? dados.deviceUuid);
  copiarSeDefinido('origem_rastreamento', dados.origem_rastreamento);
  copiarSeDefinido('motivo_encerramento', dados.motivo_encerramento);

  return resumo;
}

/**
 * Garante a existência da linha em public.sessoes_viatura ANTES de inserir em public.historico_posicoes
 * (respeita historico_posicoes_sessao_id_fkey e elimina pontos órfãos com sessao_id = null).
 */
export async function garantirSessaoViaturaNoSupabase(dados: {
  sessaoId: string | number;
  veiculoId: string | number;
  motoristaId?: string | number | null;
  tenantId?: string | number | null;
  iniciadoEm?: string | null;
  hodometroInicial?: number | null;
  qualidadeMedicao?: string | null;
  dadosFechamento?: Record<string, any> | null;
  forcarVerificacao?: boolean;
}): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const sessaoIdStr = String(dados.sessaoId || '').trim();
  const veiculoIdStr = String(dados.veiculoId || '').trim();
  if (!sessaoIdStr || sessaoIdStr === 'sem_sessao' || !veiculoIdStr) return false;

  if (!dados.forcarVerificacao && sessoesViaturaConfirmadasSet.has(sessaoIdStr)) {
    return true;
  }

  try {
    const agoraIso = dados.iniciadoEm || new Date().toISOString();
    const tenantIdFinal = getTenantAtivoConsistente(dados.tenantId);

    // Verifica primeiro se já existe (evita sobrescrever uma sessão já encerrada com status ATIVA)
    const { data: existente } = await supabase
      .from('sessoes_viatura')
      .select('id')
      .eq('id', sessaoIdStr)
      .maybeSingle();

    if (existente?.id) {
      registrarSessaoConfirmadaCache(sessaoIdStr);
      return true;
    }

    const payloadGarantia: Record<string, any> = {
      id: sessaoIdStr,
      tenant_id: tenantIdFinal,
      veiculo_id: veiculoIdStr,
      motorista_id: dados.motoristaId ? String(dados.motoristaId) : null,
      status_sessao: 'ATIVA',
      iniciado_em: agoraIso,
      hodometro_inicial: Number(dados.hodometroInicial || 0),
      distancia_gps_m: 0,
      distancia_obd_m: 0,
      distancia_final_m: 0,
      distancia_total_km: 0.0,
      tempo_movimento_segundos: 0,
      tempo_parado_segundos: 0,
      qualidade_medicao: dados.qualidadeMedicao || 'PADRAO_GPS'
    };

    const dadosFech = montarDadosFechamentoSessao(dados.dadosFechamento);
    if (Object.keys(dadosFech).length > 0) {
      payloadGarantia.dados_fechamento = dadosFech;
    }

    const { error } = await supabase
      .from('sessoes_viatura')
      .upsert([payloadGarantia], { onConflict: 'id', ignoreDuplicates: true });

    if (error) {
      console.error('[ERRO SUPABASE] garantirSessaoViaturaNoSupabase falhou:', {
        sessaoId: sessaoIdStr,
        veiculoId: veiculoIdStr,
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint
      });
      return false;
    }

    registrarSessaoConfirmadaCache(sessaoIdStr);
    return true;
  } catch (err: any) {
    console.error('[ERRO SUPABASE] Exceção em garantirSessaoViaturaNoSupabase:', err?.message || err);
    return false;
  }
}

/**
 * Criação e Abertura de Sessão 100% Nativa no Supabase (schema estrito de public.sessoes_viatura)
 */
export async function iniciarSessaoSupabase(dados: {
  sessaoId?: string | number | null;
  veiculoId: string | number;
  motoristaId?: string | number | null;
  tenantId?: string | number | null;
  hodometroInicial?: number;
  deviceUuid?: string;
  origemNome?: string;
  origemLat?: number;
  origemLng?: number;
  qualidadeMedicao?: string;
}): Promise<any> {
  if (!isSupabaseConfigured || !supabase) {
    console.warn('[iniciarSessaoSupabase] Supabase não configurado');
    return null;
  }

  const agoraIso = new Date().toISOString();
  const sessaoId = dados.sessaoId
    ? String(dados.sessaoId)
    : (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `sess-${Date.now()}`);
  const tenantIdFinal = getTenantAtivoConsistente(dados.tenantId);

  // 1. Fechar qualquer sessão anterior aberta para a viatura (exceto o mesmo sessaoId em criação)
  try {
    const { error: errClose } = await supabase
      .from('sessoes_viatura')
      .update({
        status_sessao: 'ENCERRADA',
        encerrado_em: agoraIso
      })
      .eq('veiculo_id', String(dados.veiculoId))
      .neq('id', sessaoId)
      .in('status_sessao', STATUS_SESSAO_ATIVOS_COMPAT);

    if (errClose) {
      console.warn('[iniciarSessaoSupabase] Aviso ao encerrar sessões residuais:', errClose.message, errClose.details);
    }
  } catch (e) {
    console.warn('[iniciarSessaoSupabase] Falha ao fechar sessões residuais:', e);
  }

  // 2. Inserir/atualizar sessão única ativa no Supabase usando APENAS colunas reais de public.sessoes_viatura
  const dadosIniciaisJson = montarDadosFechamentoSessao({
    origem_nome: dados.origemNome,
    origem_lat: dados.origemLat,
    origem_lng: dados.origemLng,
    device_uuid: dados.deviceUuid
  });

  const payloadNovaSessao: Record<string, any> = {
    id: sessaoId,
    veiculo_id: String(dados.veiculoId),
    motorista_id: dados.motoristaId ? String(dados.motoristaId) : null,
    tenant_id: tenantIdFinal,
    status_sessao: 'ATIVA',
    iniciado_em: agoraIso,
    hodometro_inicial: Number(dados.hodometroInicial || 0),
    distancia_gps_m: 0,
    distancia_obd_m: 0,
    distancia_final_m: 0,
    distancia_total_km: 0.0,
    tempo_movimento_segundos: 0,
    tempo_parado_segundos: 0,
    qualidade_medicao: dados.qualidadeMedicao || 'PADRAO_GPS',
    dados_fechamento: Object.keys(dadosIniciaisJson).length > 0 ? dadosIniciaisJson : {}
  };

  const { data: novaSessao, error } = await supabase
    .from('sessoes_viatura')
    .upsert([payloadNovaSessao], { onConflict: 'id' })
    .select()
    .single();

  if (error) {
    console.error('[ERRO SUPABASE] Falha ao criar sessoes_viatura:', {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
      payload: payloadNovaSessao
    });
    throw error;
  }

  registrarSessaoConfirmadaCache(sessaoId);

  // 3. Atualizar viatura no snapshot para refletir condutor e em_viagem
  try {
    await supabase
      .from('veiculos')
      .update({
        status_operacional: 'em_transito',
        em_viagem: true,
        motorista_id: dados.motoristaId ? String(dados.motoristaId) : null,
        ultima_ignicao: 1,
        ultima_atualizacao: agoraIso
      })
      .eq('id', String(dados.veiculoId));
  } catch (e) {
    console.warn('[iniciarSessaoSupabase] Falha ao atualizar veiculos snapshot:', e);
  }

  return novaSessao;
}

/**
 * Gravação de Ponto de Telemetria 100% Nativo no Supabase (historico_posicoes e veiculos snapshot)
 */
export async function gravarPontoTelemetriaSupabase(dados: {
  sessaoId?: string | number | null;
  veiculoId: string | number;
  tenantId?: string | number | null;
  latitude: number;
  longitude: number;
  velocidade: number;
  rpm?: number;
  ignicao: boolean | number;
  distanciaPercorridaM?: number;
  odometroKm?: number | null;
  precisaoGps?: number | null;
  tensaoBateria?: number | null;
  temperaturaMotor?: number | null;
  eventoTipo?: string;
  rumo?: number;
}): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;

  const agoraIso = new Date().toISOString();
  const tenantIdFinal = getTenantAtivoConsistente(dados.tenantId);
  const ignicaoBool = Boolean(dados.ignicao);
  const vel = Number(dados.velocidade || 0);

  try {
    // 0. Garante a existência da sessão pai em public.sessoes_viatura antes de gravar o ponto (evita FK 23503 / sessao_id = null)
    let sessaoIdValida: string | null = null;
    if (dados.sessaoId && String(dados.sessaoId).trim() && String(dados.sessaoId) !== 'sem_sessao') {
      const okSess = await garantirSessaoViaturaNoSupabase({
        sessaoId: String(dados.sessaoId).trim(),
        veiculoId: String(dados.veiculoId),
        tenantId: tenantIdFinal,
        iniciadoEm: agoraIso,
        hodometroInicial: dados.odometroKm ?? 0
      });
      if (okSess) {
        sessaoIdValida = String(dados.sessaoId).trim();
      }
    }

    // 1. Gravar no historico_posicoes (id auto-increment bigint gerado pelo PostgreSQL)
    const { error: errPos } = await supabase
      .from('historico_posicoes')
      .insert([{
        tenant_id: tenantIdFinal,
        sessao_id: sessaoIdValida,
        veiculo_id: String(dados.veiculoId),
        latitude: Number(dados.latitude),
        longitude: Number(dados.longitude),
        velocidade: vel,
        rpm: dados.rpm !== undefined && dados.rpm !== null ? Number(dados.rpm) : 0,
        ignicao: ignicaoBool,
        distancia_percorrida_m: dados.distanciaPercorridaM !== undefined && dados.distanciaPercorridaM !== null ? Number(dados.distanciaPercorridaM) : 0,
        odometro_km: dados.odometroKm !== undefined && dados.odometroKm !== null ? Number(Number(dados.odometroKm).toFixed(2)) : null,
        precisao_gps: dados.precisaoGps !== undefined && dados.precisaoGps !== null ? Number(dados.precisaoGps) : null,
        tensao_bateria: dados.tensaoBateria !== undefined && dados.tensaoBateria !== null ? Number(dados.tensaoBateria) : null,
        temperatura_motor: dados.temperaturaMotor !== undefined && dados.temperaturaMotor !== null ? Number(dados.temperaturaMotor) : null,
        evento_tipo: dados.eventoTipo || 'TRACKING',
        capturado_em: agoraIso,
        criado_em: agoraIso
      }]);

    if (errPos && !isErroUniqueViolation23505(errPos)) {
      console.warn('[SupabaseTelemetria] Erro ao inserir historico_posicoes:', errPos);
    }

    // 2. Atualizar snapshot da viatura
    const statusOp = vel >= 3.5 ? 'em_transito' : (ignicaoBool ? 'parado_ligado' : 'desligado');
    const updatePayload: Record<string, any> = {
      ultima_latitude: Number(dados.latitude),
      ultima_longitude: Number(dados.longitude),
      ultima_velocidade: vel,
      ultimo_rumo: Number(dados.rumo || 0),
      ultima_ignicao: ignicaoBool ? 1 : 0,
      ultimo_rpm: Number(dados.rpm || 0),
      status_operacional: statusOp,
      ultima_atualizacao: agoraIso
    };

    if (dados.odometroKm !== undefined && dados.odometroKm !== null) {
      updatePayload.odometro_atual_km = Number(dados.odometroKm);
      updatePayload.odometro_km = Number(dados.odometroKm);
    }
    if (dados.temperaturaMotor !== undefined && dados.temperaturaMotor !== null && Number(dados.temperaturaMotor) > 0) {
      updatePayload.ultima_temperatura_motor = Number(dados.temperaturaMotor);
    }
    if (dados.tensaoBateria !== undefined && dados.tensaoBateria !== null && Number(dados.tensaoBateria) > 0) {
      updatePayload.ultima_tensao_bateria = Number(dados.tensaoBateria);
    }

    await supabase
      .from('veiculos')
      .update(updatePayload)
      .eq('id', String(dados.veiculoId));

    return true;
  } catch (err) {
    console.error('[SupabaseTelemetria] Falha geral ao gravar ponto:', err);
    return false;
  }
}

export interface PontoTelemetriaItem {
  sessaoId?: string | number | null;
  veiculoId: string | number;
  tenantId?: string | number | null;
  latitude: number;
  longitude: number;
  velocidade: number;
  rpm?: number;
  ignicao: boolean | number;
  distanciaPercorridaM?: number;
  odometroKm?: number | null;
  precisaoGps?: number | null;
  tensaoBateria?: number | null;
  temperaturaMotor?: number | null;
  eventoTipo?: string;
  rumo?: number;
  capturadoEm?: string;
}

/**
 * Extrai o segundo UTC inteiro de um timestamp ISO, compatível com:
 * date_trunc('second', capturado_em AT TIME ZONE 'UTC') no PostgreSQL.
 */
export function obterSegundoUtc(capturadoEm?: string): number {
  const ms = capturadoEm ? new Date(capturadoEm).getTime() : Date.now();
  return Math.floor((Number.isFinite(ms) ? ms : Date.now()) / 1000);
}

/**
 * Identifica erro de violação de chave única PostgreSQL (23505 / idx_historico_posicoes_sessao_segundo_uniq)
 */
export function isErroUniqueViolation23505(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || err.status || '');
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  return (
    code === '23505' ||
    code === '409' ||
    msg.includes('23505') ||
    msg.includes('duplicate key') ||
    msg.includes('unique constraint') ||
    msg.includes('idx_historico_posicoes_sessao_segundo_uniq') ||
    msg.includes('idx_historico_posicoes_veiculo_segundo_uniq')
  );
}

/**
 * Calcula pontuação de completude de um ponto de telemetria, priorizando
 * sessao_id preenchido, odometro_km preenchido e distancia_percorrida_m > 0 sobre pacotes fantasmas/zerados.
 */
export function calcularPesoCompletudePonto(p: PontoTelemetriaItem): number {
  let peso = 0;
  if (p.sessaoId !== null && p.sessaoId !== undefined && String(p.sessaoId).trim() !== '') {
    peso += 12;
  }
  if (p.odometroKm !== null && p.odometroKm !== undefined && Number.isFinite(Number(p.odometroKm))) {
    peso += Number(p.odometroKm) > 0 ? 10 : 6;
  }
  if (p.distanciaPercorridaM !== null && p.distanciaPercorridaM !== undefined && Number(p.distanciaPercorridaM) > 0) {
    peso += 5;
  }
  if (p.tensaoBateria !== null && p.tensaoBateria !== undefined && Number(p.tensaoBateria) > 0) {
    peso += 2;
  }
  if (p.temperaturaMotor !== null && p.temperaturaMotor !== undefined && Number(p.temperaturaMotor) > 0) {
    peso += 2;
  }
  if (p.rpm !== null && p.rpm !== undefined && Number(p.rpm) > 0) {
    peso += 1;
  }
  if (p.precisaoGps !== null && p.precisaoGps !== undefined && Number(p.precisaoGps) > 0) {
    peso += 1;
  }
  return peso;
}

/**
 * Mescla dois pontos colidentes preservando sempre o registro mais completo
 * (sessao_id preenchido, maior odometro_km e distancia_percorrida_m > 0 nunca são sobrescritos por fallback zerado).
 */
export function escolherPontoMaisCompleto(
  existente: PontoTelemetriaItem,
  novo: PontoTelemetriaItem
): PontoTelemetriaItem {
  const pesoExistente = calcularPesoCompletudePonto(existente);
  const pesoNovo = calcularPesoCompletudePonto(novo);

  const vencedor = pesoNovo > pesoExistente ? novo : existente;
  const perdedor = pesoNovo > pesoExistente ? existente : novo;

  const odoEx = existente.odometroKm !== null && existente.odometroKm !== undefined ? Number(existente.odometroKm) : null;
  const odoNv = novo.odometroKm !== null && novo.odometroKm !== undefined ? Number(novo.odometroKm) : null;
  const odoVencedor = (odoEx !== null && odoNv !== null)
    ? Math.max(odoEx, odoNv)
    : (odoNv ?? odoEx ?? null);

  const distEx = Number(existente.distanciaPercorridaM || 0);
  const distNv = Number(novo.distanciaPercorridaM || 0);
  const distVencedor = Math.max(distEx, distNv);

  return {
    ...perdedor,
    ...vencedor,
    sessaoId: vencedor.sessaoId || perdedor.sessaoId || null,
    odometroKm: odoVencedor,
    distanciaPercorridaM: distVencedor,
    tensaoBateria: vencedor.tensaoBateria ?? perdedor.tensaoBateria,
    temperaturaMotor: vencedor.temperaturaMotor ?? perdedor.temperaturaMotor,
    precisaoGps: vencedor.precisaoGps ?? perdedor.precisaoGps,
    rumo: vencedor.rumo ?? perdedor.rumo
  };
}

/**
 * Deduplicação estrita de pontos em lote para evitar inserções redundantes no historico_posicoes:
 * 1. Ordena cronologicamente por capturadoEm e garante no máximo 1 ponto por (veiculo_id + segundo UTC),
 *    alinhado ao índice único idx_historico_posicoes_veiculo_segundo_uniq, preservando o registro mais completo.
 * 2. Blinda monotonicidade de odometro_km por veículo e preserva distancia_percorrida_m real.
 * 3. Elimina leituras consecutivas idênticas/redundantes em repouso em janela de até 2500ms.
 */
export function deduplicarPontosLoteEstrito(pontos: PontoTelemetriaItem[]): PontoTelemetriaItem[] {
  if (!pontos || pontos.length <= 1) return pontos || [];

  const resultado: PontoTelemetriaItem[] = [];
  const indicePorChaveSegundoUtc = new Map<string, number>();

  // Ordenação cronológica estrita ascendente antes de deduplicar e gravar
  const pontosOrdenados = [...pontos].sort((a, b) => {
    const tA = a.capturadoEm ? new Date(a.capturadoEm).getTime() : 0;
    const tB = b.capturadoEm ? new Date(b.capturadoEm).getTime() : 0;
    return tA - tB;
  });

  for (const ponto of pontosOrdenados) {
    const timeMs = ponto.capturadoEm ? new Date(ponto.capturadoEm).getTime() : Date.now();
    const segundoUtc = obterSegundoUtc(ponto.capturadoEm);
    const lat = Number(ponto.latitude);
    const lng = Number(ponto.longitude);
    const vel = Number(ponto.velocidade || 0);
    const rpm = Number(ponto.rpm || 0);
    const ign = Boolean(ponto.ignicao);
    const veicStr = String(ponto.veiculoId || '');

    // Chave primária estrita alinhada ao banco: (veiculo_id + segundo UTC)
    const chaveSegundoUtc = `veic_${veicStr}_${segundoUtc}`;

    const idxMesmoSegundo = indicePorChaveSegundoUtc.get(chaveSegundoUtc);
    if (idxMesmoSegundo !== undefined) {
      resultado[idxMesmoSegundo] = escolherPontoMaisCompleto(resultado[idxMesmoSegundo], ponto);
      continue;
    }

    // Critério secundário: janela próxima na mesma coordenada ou leitura idêntica em repouso
    const indiceDuplicado = resultado.findIndex(existente => {
      const exTimeMs = existente.capturadoEm ? new Date(existente.capturadoEm).getTime() : 0;
      const exLat = Number(existente.latitude);
      const exLng = Number(existente.longitude);
      const exVel = Number(existente.velocidade || 0);
      const exRpm = Number(existente.rpm || 0);
      const exIgn = Boolean(existente.ignicao);
      const exVeicStr = String(existente.veiculoId || '');

      if (exVeicStr !== veicStr) return false;

      const diffTempo = Math.abs(timeMs - exTimeMs);
      const diffLat = Math.abs(lat - exLat);
      const diffLng = Math.abs(lng - exLng);

      // Janela < 1000ms na mesma coordenada (< 0.00003 graus)
      if (diffTempo < 1000 && diffLat < 0.00003 && diffLng < 0.00003) {
        return true;
      }

      // Leitura idêntica em repouso/sem variação em janela de até 2500ms
      if (diffTempo < 2500 && diffLat < 0.00001 && diffLng < 0.00001 && exVel === vel && Math.abs(exRpm - rpm) <= 20 && exIgn === ign) {
        return true;
      }

      return false;
    });

    if (indiceDuplicado >= 0) {
      resultado[indiceDuplicado] = escolherPontoMaisCompleto(resultado[indiceDuplicado], ponto);
    } else {
      const novoIdx = resultado.length;
      resultado.push(ponto);
      indicePorChaveSegundoUtc.set(chaveSegundoUtc, novoIdx);
    }
  }

  // Blindagem monotônica de odômetro e distância dentro do lote já ordenado
  const ultimoPorVeic = new Map<string, { odo: number; lat: number; lng: number }>();
  for (let i = 0; i < resultado.length; i++) {
    const p = resultado[i];
    const vKey = String(p.veiculoId || '');
    const prev = ultimoPorVeic.get(vKey);
    let distM = Number(p.distanciaPercorridaM || 0);
    let odoKm = p.odometroKm !== null && p.odometroKm !== undefined ? Number(p.odometroKm) : null;

    if (prev) {
      if (distM <= 0 && prev.lat !== 0 && prev.lng !== 0 && (p.latitude !== 0 || p.longitude !== 0)) {
        const d = calcularHaversineMetros(prev.lat, prev.lng, Number(p.latitude), Number(p.longitude));
        if (d >= 2 && d <= 1500) {
          distM = Number(d.toFixed(2));
        }
      }
      if (prev.odo > 0) {
        const minEsperado = Number((prev.odo + (distM > 0 ? distM / 1000 : 0)).toFixed(2));
        if (odoKm === null || odoKm <= 0 || odoKm < prev.odo) {
          odoKm = minEsperado;
        }
      }
    }

    resultado[i] = {
      ...p,
      distanciaPercorridaM: distM,
      odometroKm: odoKm
    };

    ultimoPorVeic.set(vKey, {
      odo: Math.max(prev?.odo || 0, odoKm || 0),
      lat: Number(p.latitude) || prev?.lat || 0,
      lng: Number(p.longitude) || prev?.lng || 0
    });
  }

  return resultado;
}

/**
 * Insere lote em `historico_posicoes` com tolerância total ao erro PostgreSQL 23505
 * (`idx_historico_posicoes_sessao_segundo_uniq` sobre expressão date_trunc('second', ...)):
 * - Tenta inserção em lote única (caminho rápido).
 * - Se ocorrer 23505 (reenvio offline ou colisão de segundo UTC), faz fallback item a item
 *   ignorando 23505 para não perder nenhum ponto válido do lote nem travar a fila offline.
 */
export async function inserirLoteHistoricoPosicoesComTolerancia(
  rows: Record<string, any>[]
): Promise<{ ok: boolean; inseridos: number; duplicadosIgnorados: number; erro?: any }> {
  if (!isSupabaseConfigured || !supabase || !rows || rows.length === 0) {
    return { ok: true, inseridos: 0, duplicadosIgnorados: 0 };
  }

  const { error: batchErr } = await supabase
    .from('historico_posicoes')
    .insert(rows);

  if (!batchErr) {
    return { ok: true, inseridos: rows.length, duplicadosIgnorados: 0 };
  }

  if (!isErroUniqueViolation23505(batchErr)) {
    return { ok: false, inseridos: 0, duplicadosIgnorados: 0, erro: batchErr };
  }

  // Fallback seguro item a item: preserva todos os pontos novos do lote e ignora apenas 23505
  let inseridos = 0;
  let duplicadosIgnorados = 0;
  let erroFatal: any = null;

  for (const row of rows) {
    const { error: itemErr } = await supabase
      .from('historico_posicoes')
      .insert([row]);

    if (!itemErr) {
      inseridos++;
    } else if (isErroUniqueViolation23505(itemErr)) {
      duplicadosIgnorados++;
    } else {
      erroFatal = itemErr;
    }
  }

  if (erroFatal) {
    console.warn('[SupabaseTelemetria] Erro não-duplicidade durante fallback item a item:', erroFatal);
    return { ok: false, inseridos, duplicadosIgnorados, erro: erroFatal };
  }

  if (duplicadosIgnorados > 0) {
    console.info(`[SupabaseTelemetria] Conflito 23505 tratado sem perda: ${inseridos} inseridos, ${duplicadosIgnorados} duplicados ignorados.`);
  }

  return { ok: true, inseridos, duplicadosIgnorados };
}

// Trava contra execuções concorrentes ou sobrepostas de gravação de lote no mesmo intervalo
let isGravandoLoteSupabaseEmProgresso = false;

// Memória em tempo de execução dos últimos pontos/segundos UTC confirmados no historico_posicoes
// para blindar a inserção final contra duplicações consecutivas entre lotes diferentes
const ultimosPontosGravadosHistoricoMap = new Map<string, { timeMs: number; lat: number; lng: number; vel: number; rpm: number; ign: boolean }>();
const segundosUtcConfirmadosSet = new Set<string>();

function registrarSegundoUtcConfirmado(chave: string): void {
  segundosUtcConfirmadosSet.add(chave);
  if (segundosUtcConfirmadosSet.size > 2000) {
    const primeiro = segundosUtcConfirmadosSet.values().next().value;
    if (primeiro) segundosUtcConfirmadosSet.delete(primeiro);
  }
}

/**
 * Gravação de Lote (Batch) de Pontos de Telemetria no Supabase
 */
export async function gravarLoteTelemetriaSupabase(pontos: PontoTelemetriaItem[]): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase || !pontos || pontos.length === 0) return false;
  if (isGravandoLoteSupabaseEmProgresso) {
    console.warn('[SupabaseTelemetria] Drenagem/gravação de lote em andamento, adiando execução concorrente.');
    return false;
  }

  isGravandoLoteSupabaseEmProgresso = true;
  try {
    const tenantPadraoLote = getTenantAtivoConsistente();

    // 1. Deduplicação estrita interna do lote (1 item por sessao_id + segundo UTC, priorizando odometro_km e distancia > 0)
    const pontosUnicos = deduplicarPontosLoteEstrito(pontos);
    if (pontosUnicos.length === 0) return true;

    // 2. Blindagem entre lotes consecutivos: filtra pontos cujo (sessao_id + segundo UTC) já foi confirmado no banco
    const pontosFiltradosFinal: PontoTelemetriaItem[] = [];
    const chavesParaConfirmar: Array<{
      chaveSegundo: string;
      vKey: string;
      snapshot: { timeMs: number; lat: number; lng: number; vel: number; rpm: number; ign: boolean };
    }> = [];

    for (const p of pontosUnicos) {
      const vKey = `${p.veiculoId || ''}_${p.sessaoId || ''}`;
      const timeMs = p.capturadoEm ? new Date(p.capturadoEm).getTime() : Date.now();
      const segundoUtc = obterSegundoUtc(p.capturadoEm);
      const chaveSegundo = `veic_${String(p.veiculoId || '')}_${segundoUtc}`;

      if (segundosUtcConfirmadosSet.has(chaveSegundo)) {
        continue;
      }

      const lat = Number(p.latitude);
      const lng = Number(p.longitude);
      const vel = Number(p.velocidade || 0);
      const rpm = Number(p.rpm || 0);
      const ign = Boolean(p.ignicao);

      const ultGravado = ultimosPontosGravadosHistoricoMap.get(vKey);
      if (ultGravado) {
        const diffTempo = Math.abs(timeMs - ultGravado.timeMs);
        const diffLat = Math.abs(lat - ultGravado.lat);
        const diffLng = Math.abs(lng - ultGravado.lng);

        // Se está parado/sem variação em menos de 2500ms
        if (diffTempo < 2500 && diffLat < 0.00001 && diffLng < 0.00001 && vel === ultGravado.vel && Math.abs(rpm - ultGravado.rpm) <= 20 && ign === ultGravado.ign) {
          continue;
        }
      }

      pontosFiltradosFinal.push(p);
      chavesParaConfirmar.push({
        chaveSegundo,
        vKey,
        snapshot: { timeMs, lat, lng, vel, rpm, ign }
      });
    }

    if (pontosFiltradosFinal.length === 0) return true;

    // 2.5 Garante que todas as sessões referenciadas no lote existam em public.sessoes_viatura ANTES do insert
    const sessoesPorGarantir = new Map<string, PontoTelemetriaItem>();
    for (const p of pontosFiltradosFinal) {
      const sStr = p.sessaoId ? String(p.sessaoId).trim() : '';
      if (sStr && sStr !== 'sem_sessao' && !sessoesPorGarantir.has(sStr)) {
        sessoesPorGarantir.set(sStr, p);
      }
    }
    const sessoesConfirmadasNoLote = new Set<string>();
    for (const [sStr, sample] of sessoesPorGarantir.entries()) {
      const okGarantia = await garantirSessaoViaturaNoSupabase({
        sessaoId: sStr,
        veiculoId: String(sample.veiculoId),
        tenantId: getTenantAtivoConsistente(sample.tenantId || tenantPadraoLote),
        iniciadoEm: sample.capturadoEm || new Date().toISOString(),
        hodometroInicial: sample.odometroKm ?? 0
      });
      if (okGarantia) {
        sessoesConfirmadasNoLote.add(sStr);
      }
    }

    const rows = pontosFiltradosFinal.map(p => {
      const agoraIso = p.capturadoEm || new Date().toISOString();
      const tenantFinal = getTenantAtivoConsistente(p.tenantId || tenantPadraoLote);
      const sStr = p.sessaoId ? String(p.sessaoId).trim() : '';
      return {
        tenant_id: tenantFinal,
        sessao_id: (sStr && sessoesConfirmadasNoLote.has(sStr)) ? sStr : null,
        veiculo_id: String(p.veiculoId),
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        velocidade: Number(p.velocidade || 0),
        rpm: p.rpm !== undefined && p.rpm !== null ? Number(p.rpm) : 0,
        ignicao: Boolean(p.ignicao),
        distancia_percorrida_m: p.distanciaPercorridaM !== undefined && p.distanciaPercorridaM !== null ? Number(p.distanciaPercorridaM) : 0,
        odometro_km: p.odometroKm !== undefined && p.odometroKm !== null ? Number(Number(p.odometroKm).toFixed(2)) : null,
        precisao_gps: p.precisaoGps !== undefined && p.precisaoGps !== null ? Number(p.precisaoGps) : null,
        tensao_bateria: p.tensaoBateria !== undefined && p.tensaoBateria !== null ? Number(p.tensaoBateria) : null,
        temperatura_motor: p.temperaturaMotor !== undefined && p.temperaturaMotor !== null ? Number(p.temperaturaMotor) : null,
        evento_tipo: p.eventoTipo || 'TRACKING_BATCH',
        capturado_em: agoraIso,
        criado_em: agoraIso
      };
    });

    const resultadoInsercao = await inserirLoteHistoricoPosicoesComTolerancia(rows);

    if (!resultadoInsercao.ok) {
      console.warn('[SupabaseTelemetria] Erro ao gravar lote no historico_posicoes:', resultadoInsercao.erro);
      return false;
    }

    // Só registra no cache de confirmados APÓS sucesso real no Supabase (evita perda em retry offline)
    for (const item of chavesParaConfirmar) {
      registrarSegundoUtcConfirmado(item.chaveSegundo);
      ultimosPontosGravadosHistoricoMap.set(item.vKey, item.snapshot);
    }

    // Atualiza o snapshot do veículo com o último ponto do lote
    const ultPonto = pontosFiltradosFinal[pontosFiltradosFinal.length - 1];
    if (ultPonto) {
      const agoraIso = new Date().toISOString();
      const ignicaoBool = Boolean(ultPonto.ignicao);
      const vel = Number(ultPonto.velocidade || 0);
      const statusOp = vel >= 3.5 ? 'em_transito' : (ignicaoBool ? 'parado_ligado' : 'desligado');

      const updatePayload: Record<string, any> = {
        ultima_latitude: Number(ultPonto.latitude),
        ultima_longitude: Number(ultPonto.longitude),
        ultima_velocidade: vel,
        ultimo_rumo: Number(ultPonto.rumo || 0),
        ultima_ignicao: ignicaoBool ? 1 : 0,
        ultimo_rpm: Number(ultPonto.rpm || 0),
        status_operacional: statusOp,
        ultima_atualizacao: agoraIso
      };

      if (ultPonto.odometroKm !== undefined && ultPonto.odometroKm !== null) {
        updatePayload.odometro_atual_km = Number(ultPonto.odometroKm);
        updatePayload.odometro_km = Number(ultPonto.odometroKm);
      }
      if (ultPonto.temperaturaMotor !== undefined && ultPonto.temperaturaMotor !== null && Number(ultPonto.temperaturaMotor) > 0) {
        updatePayload.ultima_temperatura_motor = Number(ultPonto.temperaturaMotor);
      }
      if (ultPonto.tensaoBateria !== undefined && ultPonto.tensaoBateria !== null && Number(ultPonto.tensaoBateria) > 0) {
        updatePayload.ultima_tensao_bateria = Number(ultPonto.tensaoBateria);
      }

      await supabase
        .from('veiculos')
        .update(updatePayload)
        .eq('id', String(ultPonto.veiculoId));
    }

    return true;
  } catch (err) {
    console.error('[SupabaseTelemetria] Falha geral ao gravar lote:', err);
    return false;
  } finally {
    isGravandoLoteSupabaseEmProgresso = false;
  }
}

/**
 * Calcula a distância em metros entre duas coordenadas geográficas via fórmula de Haversine
 */
export function calcularHaversineMetros(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // Raio da Terra em metros
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Filtro de validação de ponto GPS com trava estrita anti-teletransporte e anti-drift
 */
export function filtrarPontoValido(
  novoPonto: { lat: number; lng: number; acuracia: number },
  ultimoPontoValido: { lat: number; lng: number; timestamp: number } | null
): boolean {
  // Acurácia mínima de satélite
  if (!novoPonto.acuracia || novoPonto.acuracia <= 0 || novoPonto.acuracia > 20) {
    return false;
  }

  if (!ultimoPontoValido) return true;

  const deltaTempoSeg = Math.max((Date.now() - ultimoPontoValido.timestamp) / 1000, 1);
  const deltaMetros = calcularHaversineMetros(
    ultimoPontoValido.lat,
    ultimoPontoValido.lng,
    novoPonto.lat,
    novoPonto.lng
  );

  // Trava física: se a velocidade do salto for superior a 130 km/h (36 m/s), é ruído de antena/cache
  const velocidadeSaltoKmh = (deltaMetros / deltaTempoSeg) * 3.6;
  if (deltaMetros > 50 && velocidadeSaltoKmh > 130) {
    console.warn(`[Anti-Drift] Salto descartado: ${deltaMetros.toFixed(1)}m em ${deltaTempoSeg.toFixed(1)}s (${velocidadeSaltoKmh.toFixed(1)} km/h)`);
    return false;
  }

  // Se o deslocamento for zero, não acumular distância artificial
  return true;
}

class TelemetriaService {
  private static instance: TelemetriaService;

  private constructor() {}

  public static getInstance(): TelemetriaService {
    if (!TelemetriaService.instance) {
      TelemetriaService.instance = new TelemetriaService();
    }
    return TelemetriaService.instance;
  }

  /**
   * Normaliza o tipo de combustível cadastrado no veículo
   */
  public normalizarTipoCombustivel(tipo?: string | null): 'gasolina' | 'etanol' | 'diesel' | 'flex' {
    if (!tipo) return 'flex';
    const t = tipo.toLowerCase();
    if (t.includes('diesel')) return 'diesel';
    if (t.includes('etanol') || t.includes('álcool') || t.includes('alcool')) return 'etanol';
    if (t.includes('gasolina')) return 'gasolina';
    return 'flex';
  }

  /**
   * Calcula as métricas de consumo e saúde do motor a partir dos PIDs do OBD2
   */
  public calcularMetricas(input: TelemetriaPidsInput): MetricasConsumoECU {
    const rawVel = Math.max(0, Number(input.velocidade_kmh ?? 0));
    // Corte de flutuação de satélite: se menor que 4 km/h, trata como 0 km/h (BUILD-151)
    const velocidade = rawVel < 4 ? 0 : rawVel;
    const rpm = Math.max(0, Number(input.rpm ?? 0));
    const tempMotor = Number(input.temperatura_motor ?? 0);
    const tensaoBateria = +(Number(input.tensao_bateria_v ?? 0)).toFixed(1);
    const nivelTanque = Math.min(100, Math.max(0, Math.round(Number(input.nivel_combustivel_pct ?? 0))));
    const ignicaoAtiva = input.ignicao === undefined || input.ignicao === null 
      ? (velocidade > 0 || rpm > 400) 
      : Boolean(input.ignicao);

    // Identificação do tipo de combustível
    const combustivelKey = this.normalizarTipoCombustivel(input.tipo_combustivel);
    const { razaoEstequiometrica, densidadeGPorL } = PROPRIEDADES_COMBUSTIVEL[combustivelKey];

    let consumoLH = 0;
    let kmL = 0;
    let textoConsumo = '0.0 L/h';

    if (!ignicaoAtiva && velocidade < 1 && rpm < 300) {
      // Motor desligado
      consumoLH = 0.0;
      kmL = 0.0;
      textoConsumo = '0.0 L/h';
    } else {
      let mafGs = input.maf_gs ? Number(input.maf_gs) : null;

      // Fallback para veículos sem sensor MAF (PID 0110): estimativa por RPM e carga
      if (!mafGs || mafGs <= 0) {
        if (velocidade < 2) {
          // Parado ligado em marcha lenta: MAF estimado entre 2.0 e 3.2 g/s
          mafGs = 2.0 + (rpm / 800) * 0.9;
        } else {
          // Em deslocamento: modelo Speed-Density empírico para motor 1.6L - 2.0L
          const fatorCarga = 0.35 + Math.min(velocidade, 120) / 200;
          mafGs = 2.4 + ((rpm * 1.6 * 0.75 * 1.184) / 120) * fatorCarga;
        }
      }

      // Cálculo instantâneo: L/h = (MAF * 3600) / (Razão * Densidade)
      const denominador = razaoEstequiometrica * densidadeGPorL;
      consumoLH = +((mafGs * 3600) / denominador).toFixed(2);

      // Tratamento para velocidade < 2 km/h vs >= 2 km/h
      if (velocidade < 2) {
        // Exibir métrica em Litros/Hora (ex: "1.1 L/h - Parado Ligado" ou "0.8 L/h")
        const formattedLh = consumoLH.toFixed(1);
        textoConsumo = `${formattedLh} L/h - Parado Ligado`;
        kmL = 0.0;
      } else {
        // km/L = velocidade / L_por_hora (limitar visualmente entre 0 e 35 km/L)
        const calcKml = consumoLH > 0 ? velocidade / consumoLH : 0;
        kmL = +(Math.min(35, Math.max(0, calcKml))).toFixed(1);
        textoConsumo = `${kmL.toFixed(1)} km/L`;
      }
    }

    // Status da temperatura do motor:
    // Verde: até 95°C | Amarelo: 96°C a 105°C | Vermelho piscante: > 105°C "Superaquecimento"
    let temperaturaStatus: 'normal' | 'alerta' | 'critico' = 'normal';
    if (tempMotor > 105) {
      temperaturaStatus = 'critico';
    } else if (tempMotor >= 96) {
      temperaturaStatus = 'alerta';
    }

    return {
      consumo_lh: consumoLH,
      km_l: kmL,
      texto_consumo: textoConsumo,
      nivel_tanque_pct: nivelTanque,
      temperatura_motor: +tempMotor.toFixed(1),
      temperatura_status: temperaturaStatus,
      tensao_v: tensaoBateria,
      rpm: Math.round(rpm),
      velocidade: Math.round(velocidade)
    };
  }

  /**
   * Helper para serialização de dados extras no formato exato solicitado:
   * {"km_l": 11.4, "consumo_lh": 1.2, "nivel_tanque_pct": 68, "tensao_v": 13.8}
   */
  public serializarDadosExtras(metricas: MetricasConsumoECU, extras?: Record<string, any>): string {
    const payload = {
      km_l: metricas.km_l,
      consumo_lh: metricas.consumo_lh,
      nivel_tanque_pct: metricas.nivel_tanque_pct,
      tensao_v: metricas.tensao_v,
      ...(extras || {})
    };
    return JSON.stringify(payload);
  }

  // =========================================================================
  // GESTÃO DE FOREGROUND SERVICE, NOTIFICAÇÃO CONTÍNUA E WAKELOCK (TELA APAGADA)
  // =========================================================================
  private wakeLockSentinel: any = null;
  private notifAtiva: any = null;

  /**
   * Solicita WakeLock da tela / CPU para evitar suspensão profunda do dispositivo móvel
   */
  public async ativarWakeLock(contexto?: { veiculoId?: string | number; sessaoId?: string | number; tenantId?: string | number; odometroBaseKm?: number }): Promise<boolean> {
    try {
      // 1. Invoca Foreground Service Nativo Android via JavascriptInterface se disponível no APK
      if (typeof window !== 'undefined' && (window as any).NativeForegroundService?.startService) {
        try {
          // 1. Configura contexto (sessaoId, veiculoId, tenantId, odometroBaseKm e distância = 0 m)
          //    ESTRITAMENTE ANTES de chamar startService(), impedindo que o primeiro fix GPS use contexto/distância antigos.
          if (contexto) {
            const url = import.meta.env.VITE_SUPABASE_URL || 'https://uyxiudoatazmtxatuitg.supabase.co';
            const anon = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_knvtLX1E4xIAKI5LWmciqw_NN057PBo';
            const odoBase = Number(contexto.odometroBaseKm) || 0;

            const tenantAtivoJava = getTenantAtivoConsistente(contexto.tenantId);
            if (typeof (window as any).NativeForegroundService.setTrackingContextWithOdometro === 'function') {
              (window as any).NativeForegroundService.setTrackingContextWithOdometro(
                String(contexto.veiculoId || ''),
                String(contexto.sessaoId || ''),
                tenantAtivoJava,
                url,
                anon,
                odoBase
              );
              console.log(`[TelemetriaService] Contexto nativo zerado e configurado ANTES do startService (odômetro base: ${odoBase} km, tenant: ${tenantAtivoJava})`);
            } else if (typeof (window as any).NativeForegroundService.setTrackingContext === 'function') {
              (window as any).NativeForegroundService.setTrackingContext(
                String(contexto.veiculoId || ''),
                String(contexto.sessaoId || ''),
                tenantAtivoJava,
                url,
                anon
              );
            }
          }

          // 2. Inicia o Foreground Service nativo já com o novo contexto zerado em 0 m
          (window as any).NativeForegroundService.startService();
          console.log('[TelemetriaService] NativeForegroundService iniciado no APK Android.');

          // IMPORTANTE: NÃO chamar requestIgnoreBatteryOptimizations() automaticamente na abertura/ativarWakeLock.
          // Disparar a tela nativa de otimização de bateria automaticamente durante o boot ou sem interação
          // explícita do usuário pode causar fechamento/conflito de ciclo de vida no Android 12–16.
          // Use solicitarExclusaoOtimizacaoBateriaManual() apenas sob ação explícita do condutor.
        } catch (e) {
          console.warn('[TelemetriaService] Erro ao iniciar NativeForegroundService:', e);
        }
      }

      // 2. WakeLock Web / PWA padrão
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
        this.wakeLockSentinel = await (navigator as any).wakeLock.request('screen');
        this.wakeLockSentinel.addEventListener('release', () => {
          this.wakeLockSentinel = null;
        });
        return true;
      }
    } catch (e) {
      console.warn('[TelemetriaService] WakeLock não concedido pelo SO:', e);
    }
    return false;
  }

  /**
   * Solicita exclusão de otimização de bateria exclusivamente sob ação manual do usuário,
   * com captura total de erros para jamais derrubar o aplicativo.
   */
  public solicitarExclusaoOtimizacaoBateriaManual(): boolean {
    try {
      const bridge = typeof window !== 'undefined' ? (window as any).NativeForegroundService : null;
      if (!bridge || typeof bridge.requestIgnoreBatteryOptimizations !== 'function') {
        return false;
      }
      if (typeof bridge.isIgnoringBatteryOptimizations === 'function' && bridge.isIgnoringBatteryOptimizations()) {
        return true;
      }
      bridge.requestIgnoreBatteryOptimizations();
      return true;
    } catch (e) {
      console.warn('[TelemetriaService] Falha tratada ao abrir otimização de bateria:', e);
      return false;
    }
  }

  /**
   * Libera o WakeLock do sistema e opcionalmente encerra o serviço de rastreamento nativo.
   * Por padrão (encerrarServicoNativo = false), NÃO interrompe o TrackingForegroundService,
   * permitindo que o GPS nativo continue ativo com a tela apagada/bloqueada.
   */
  public async liberarWakeLock(encerrarServicoNativo: boolean = false): Promise<void> {
    // Para o Foreground Service Nativo no APK SOMENTE se for encerramento explícito de corrida/turno
    if (encerrarServicoNativo && typeof window !== 'undefined' && (window as any).NativeForegroundService?.stopService) {
      try {
        (window as any).NativeForegroundService.stopService();
        console.log('[TelemetriaService] NativeForegroundService interrompido explicitamente.');
      } catch (e) {}
    }

    if (this.wakeLockSentinel) {
      try {
        await this.wakeLockSentinel.release();
      } catch (e) {}
      this.wakeLockSentinel = null;
    }
  }

  /**
   * Gerencia notificação persistente de Foreground Service para garantir execução com tela apagada
   */
  public async gerenciarForegroundNotification(ativo: boolean, placa?: string): Promise<void> {
    if (typeof window === 'undefined') return;

    try {
      if (!('Notification' in window)) return;

      if (ativo) {
        if (Notification.permission === 'default') {
          await Notification.requestPermission().catch(() => {});
        }

        if (Notification.permission === 'granted') {
          const titulo = 'Frotas-360: Monitoramento de Frota Ativo';
          const opcoes: any = {
            body: placa ? `Viatura ${placa} em monitoramento contínuo.` : 'Rastreamento GPS contínuo e telemetria operacional.',
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: 'frotas360-foreground-tracking',
            renotify: false,
            silent: true,
            requireInteraction: true
          };

          if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
            const reg = await navigator.serviceWorker.ready;
            await reg.showNotification(titulo, opcoes);
          } else if (!this.notifAtiva) {
            this.notifAtiva = new Notification(titulo, opcoes);
          }
        }
      } else {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          const notifs = await reg.getNotifications({ tag: 'frotas360-foreground-tracking' });
          notifs.forEach(n => n.close());
        }
        if (this.notifAtiva) {
          this.notifAtiva.close();
          this.notifAtiva = null;
        }
      }
    } catch (err) {
      console.warn('[TelemetriaService] Falha ao gerenciar foreground notification:', err);
    }
  }
}

export const telemetriaService = TelemetriaService.getInstance();

/**
 * Encerramento Atômico e Síncrono de Sessão no Supabase e SQLite Local
 * Também exportada como finalizarSessaoVeiculo para compatibilidade e robustez
 */
export async function encerrarSessaoCompleta(
  sessaoId: string | number | null | undefined,
  veiculoId: string | number,
  distanciaTotalMetros: number,
  dadosExtras?: Record<string, any>
): Promise<boolean> {
  const agoraIso = new Date().toISOString();
  const distKm = Number((distanciaTotalMetros / 1000).toFixed(2));
  const distM = Math.round(distanciaTotalMetros);

  const supabaseAction = async () => {
    if (!isSupabaseConfigured || !supabase) return;

    // 1. Se sessaoId existir, fecha diretamente pelo ID.
    // Se não existir, busca a última sessão 'em_andamento' desse veiculo_id como fallback seguro.
    let idParaFechar = sessaoId ? String(sessaoId) : null;

    if (!idParaFechar) {
      try {
        const { data: sessaoAberta } = await supabase
          .from('sessoes_viatura')
          .select('id')
          .eq('veiculo_id', String(veiculoId))
          .in('status_sessao', STATUS_SESSAO_ATIVOS_COMPAT)
          .order('iniciado_em', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (sessaoAberta && sessaoAberta.id) {
          idParaFechar = String(sessaoAberta.id);
        }
      } catch (e) {
        console.warn('[Supabase] Falha ao localizar sessão aberta por veiculo_id:', e);
      }
    }

    const distGpsM = dadosExtras?.distancia_gps_m !== undefined && dadosExtras?.distancia_gps_m !== null
      ? Math.round(Number(dadosExtras.distancia_gps_m))
      : 0;
    const distObdM = dadosExtras?.distancia_obd_m !== undefined && dadosExtras?.distancia_obd_m !== null
      ? Math.round(Number(dadosExtras.distancia_obd_m))
      : 0;
    const distFinalEfetivaM = dadosExtras?.distancia_final_m !== undefined && dadosExtras?.distancia_final_m !== null
      ? Math.round(Number(dadosExtras.distancia_final_m))
      : (distM > 0 ? distM : Math.max(distGpsM, distObdM));
    const distFinalEfetivaKm = Number((distFinalEfetivaM / 1000).toFixed(2));
    const encerradoEmFinal = dadosExtras?.encerrado_em || dadosExtras?.finalizado_em || agoraIso;

    const tempoParadoSeg = dadosExtras?.tempo_parado_segundos !== undefined && dadosExtras?.tempo_parado_segundos !== null
      ? Math.round(Number(dadosExtras.tempo_parado_segundos))
      : (dadosExtras?.tempoParado !== undefined ? Math.round(Number(dadosExtras.tempoParado)) : (dadosExtras?.tempo_parado_minutos ? Math.round(Number(dadosExtras.tempo_parado_minutos) * 60) : 0));
    const duracaoTotalSeg = dadosExtras?.duracao_minutos ? Math.round(Number(dadosExtras.duracao_minutos) * 60) : 0;
    const tempoMovimentoSeg = dadosExtras?.tempo_movimento_segundos !== undefined && dadosExtras?.tempo_movimento_segundos !== null
      ? Math.round(Number(dadosExtras.tempo_movimento_segundos))
      : (dadosExtras?.tempoMovimento !== undefined ? Math.round(Number(dadosExtras.tempoMovimento)) : Math.max(0, duracaoTotalSeg - tempoParadoSeg));

    const consumoMedioKml = Number(dadosExtras?.consumo_medio_kml || 0);
    const consumoCombustivelEst = dadosExtras?.consumo_combustivel_estimado !== undefined && dadosExtras?.consumo_combustivel_estimado !== null
      ? Number(Number(dadosExtras.consumo_combustivel_estimado).toFixed(2))
      : (consumoMedioKml > 0 && distFinalEfetivaKm > 0 ? Number((distFinalEfetivaKm / consumoMedioKml).toFixed(2)) : null);

    const odoFinalVal = dadosExtras?.hodometro_final ?? dadosExtras?.km_final ?? null;
    const odoInicialVal = dadosExtras?.hodometro_inicial ?? dadosExtras?.km_inicial ?? null;
    const dadosFechamentoJson = montarDadosFechamentoSessao(dadosExtras);

    // Payload estritamente aderente às 18 colunas reais de public.sessoes_viatura
    const payloadFechamentoEstrito: Record<string, any> = {
      status_sessao: 'ENCERRADA',
      encerrado_em: encerradoEmFinal,
      distancia_gps_m: distGpsM,
      distancia_obd_m: distObdM,
      distancia_final_m: distFinalEfetivaM,
      distancia_total_km: distFinalEfetivaKm,
      tempo_movimento_segundos: tempoMovimentoSeg,
      tempo_parado_segundos: tempoParadoSeg,
      qualidade_medicao: dadosExtras?.qualidade_medicao || 'PADRAO_GPS',
      dados_fechamento: dadosFechamentoJson
    };

    if (odoFinalVal !== null && odoFinalVal !== undefined && !isNaN(Number(odoFinalVal))) {
      payloadFechamentoEstrito.hodometro_final = Number(odoFinalVal);
    }
    if (consumoCombustivelEst !== null && !isNaN(consumoCombustivelEst)) {
      payloadFechamentoEstrito.consumo_combustivel_estimado = consumoCombustivelEst;
    }

    if (idParaFechar) {
      // Verifica se já existe no Supabase; se iniciou offline e ainda não foi criada, cria via upsert completo
      const { data: sessExistente } = await supabase
        .from('sessoes_viatura')
        .select('id, dados_fechamento')
        .eq('id', idParaFechar)
        .maybeSingle();

      if (sessExistente?.id) {
        const dadosMesclados = {
          ...(sessExistente.dados_fechamento && typeof sessExistente.dados_fechamento === 'object' ? sessExistente.dados_fechamento : {}),
          ...dadosFechamentoJson
        };
        const { error: erroSessao } = await supabase
          .from('sessoes_viatura')
          .update({ ...payloadFechamentoEstrito, dados_fechamento: dadosMesclados })
          .eq('id', idParaFechar);

        if (erroSessao) {
          console.error('[ERRO SUPABASE] Falha ao fechar sessoes_viatura (UPDATE):', erroSessao);
          throw erroSessao;
        }
      } else {
        const tenantFinal = getTenantAtivoConsistente(dadosExtras?.tenant_id);
        const { error: erroUpsert } = await supabase
          .from('sessoes_viatura')
          .upsert([{
            id: idParaFechar,
            tenant_id: tenantFinal,
            veiculo_id: String(veiculoId),
            motorista_id: dadosExtras?.motorista_id ? String(dadosExtras.motorista_id) : null,
            iniciado_em: dadosExtras?.iniciado_em || encerradoEmFinal,
            hodometro_inicial: odoInicialVal !== null && !isNaN(Number(odoInicialVal)) ? Number(odoInicialVal) : 0,
            ...payloadFechamentoEstrito
          }], { onConflict: 'id' });

        if (erroUpsert) {
          console.error('[ERRO SUPABASE] Falha ao fechar sessoes_viatura (UPSERT):', erroUpsert);
          throw erroUpsert;
        }
      }
      registrarSessaoConfirmadaCache(idParaFechar);
    } else {
      // Fallback em lote caso não tenha um ID específico: encerra qualquer sessão ativa do veículo
      const { error: erroSessaoLote } = await supabase
        .from('sessoes_viatura')
        .update(payloadFechamentoEstrito)
        .eq('veiculo_id', String(veiculoId))
        .in('status_sessao', STATUS_SESSAO_ATIVOS_COMPAT);

      if (erroSessaoLote) {
        console.warn('[Supabase] Falha ao encerrar sessões residuais do veiculo:', erroSessaoLote);
      }
    }

    // 2. Libera o veículo no snapshot imediatamente (elimina estado 'em_transito' no CCO)
    const { error: erroVeiculo } = await supabase
      .from('veiculos')
      .update({
        status_operacional: 'disponivel',
        em_viagem: false,
        motorista_id: null,
        motorista_ativo_id: null,
        ultima_velocidade: 0,
        ultimo_rpm: 0,
        ultima_ignicao: 0,
        atualizado_em: agoraIso,
        ultima_atualizacao: agoraIso
      })
      .eq('id', String(veiculoId));

    if (erroVeiculo) {
      console.error('[ERRO SUPABASE] Falha ao atualizar veiculos para disponivel:', erroVeiculo);
    }
  };

  const d1Action = async () => {
    try {
      if (sessaoId) {
        await supabaseApi.encerrarSessaoViatura(sessaoId, {
          status: 'finalizado',
          distancia_final_m: distM,
          distancia_km: distKm,
          distancia_total_km: distKm,
          finalizado_em: agoraIso,
          ...(dadosExtras || {})
        });
      }
      await supabaseApi.atualizarStatusVeiculo(veiculoId, {
        status_operacional: 'disponivel',
        motorista_id: null,
        ultima_ignicao: 0,
        ultimo_rpm: 0,
        ultima_velocidade: 0,
        ultima_atualizacao: agoraIso
      });
    } catch (e) {
      console.warn('[SupabaseTelemetria] Falha no encerramento atômico:', e);
    }
  };

  try {
    await dbRouter.executeWrite(d1Action, supabaseAction);
    return true;
  } catch (err) {
    console.error('[TelemetriaService] Falha no encerramento atômico da sessão:', err);
    return false;
  }
}

/**
 * Alias direto para finalizarSessaoVeiculo
 */
export async function finalizarSessaoVeiculo(
  sessaoId: string | null,
  veiculoId: string,
  distanciaMetros: number
): Promise<void> {
  await encerrarSessaoCompleta(sessaoId, veiculoId, distanciaMetros);
}
