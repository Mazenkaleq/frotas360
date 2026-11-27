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

/**
 * Criação e Abertura de Sessão 100% Nativa no Supabase
 */
export async function iniciarSessaoSupabase(dados: {
  veiculoId: string | number;
  motoristaId?: string | number | null;
  tenantId?: string | number | null;
  hodometroInicial?: number;
  deviceUuid?: string;
  origemNome?: string;
  origemLat?: number;
  origemLng?: number;
}): Promise<any> {
  if (!isSupabaseConfigured || !supabase) {
    console.warn('[iniciarSessaoSupabase] Supabase não configurado');
    return null;
  }

  const agoraIso = new Date().toISOString();
  const sessaoId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `sess-${Date.now()}`;
  const tenantIdFinal = getTenantAtivoConsistente(dados.tenantId);

  // 1. Fechar qualquer sessão anterior aberta para a viatura
  try {
    await supabase
      .from('sessoes_viatura')
      .update({
        status: 'finalizado',
        status_sessao: 'finalizada',
        finalizado_em: agoraIso,
        encerrado_em: agoraIso
      })
      .eq('veiculo_id', String(dados.veiculoId))
      .in('status_sessao', ['em_andamento', 'ativo']);
  } catch (e) {
    console.warn('[iniciarSessaoSupabase] Falha ao fechar sessões residuais:', e);
  }

  // 2. Inserir nova sessão ativa no Supabase
  const payloadNovaSessao = {
    id: sessaoId,
    veiculo_id: String(dados.veiculoId),
    motorista_id: dados.motoristaId ? String(dados.motoristaId) : null,
    tenant_id: tenantIdFinal,
    status: 'ativo',
    status_sessao: 'em_andamento',
    iniciado_em: agoraIso,
    hodometro_inicial: Number(dados.hodometroInicial || 0),
    distancia_gps_m: 0,
    distancia_obd_m: 0,
    distancia_final_m: 0,
    distancia_total_km: 0.0,
    qualidade_medicao: 'PADRAO_GPS'
  };

  const { data: novaSessao, error } = await supabase
    .from('sessoes_viatura')
    .insert([payloadNovaSessao])
    .select()
    .single();

  if (error) {
    console.error('[ERRO SUPABASE] Falha ao criar sessoes_viatura:', error);
    throw error;
  }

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
    // 1. Gravar no historico_posicoes (id auto-increment bigint gerado pelo PostgreSQL)
    const { error: errPos } = await supabase
      .from('historico_posicoes')
      .insert([{
        tenant_id: tenantIdFinal,
        sessao_id: dados.sessaoId ? String(dados.sessaoId) : null,
        veiculo_id: String(dados.veiculoId),
        latitude: Number(dados.latitude),
        longitude: Number(dados.longitude),
        velocidade: vel,
        rpm: dados.rpm !== undefined && dados.rpm !== null ? Number(dados.rpm) : 0,
        ignicao: ignicaoBool,
        distancia_percorrida_m: dados.distanciaPercorridaM !== undefined && dados.distanciaPercorridaM !== null ? Number(dados.distanciaPercorridaM) : null,
        odometro_km: dados.odometroKm !== undefined && dados.odometroKm !== null ? Number(Number(dados.odometroKm).toFixed(2)) : null,
        precisao_gps: dados.precisaoGps !== undefined && dados.precisaoGps !== null ? Number(dados.precisaoGps) : null,
        tensao_bateria: dados.tensaoBateria !== undefined && dados.tensaoBateria !== null ? Number(dados.tensaoBateria) : null,
        temperatura_motor: dados.temperaturaMotor !== undefined && dados.temperaturaMotor !== null ? Number(dados.temperaturaMotor) : null,
        evento_tipo: dados.eventoTipo || 'TRACKING',
        capturado_em: agoraIso,
        criado_em: agoraIso
      }]);

    if (errPos) {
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
 * Deduplicação estrita de pontos em lote para evitar inserções redundantes no historico_posicoes:
 * 1. Elimina registros do mesmo sessao_id / veiculo_id quando ocorrerem na mesma janela de tempo (< 1200ms)
 *    e na mesma coordenada (delta lat/lng < 0.00003 graus ~ 3 metros), preservando leituras com métricas ricas.
 * 2. Elimina leituras consecutivas idênticas/redundantes (mesma latitude, longitude, velocidade, rpm e ignição)
 *    em janelas de até 3000ms quando não há deslocamento nem alteração de telemetria da viatura.
 */
export function deduplicarPontosLoteEstrito(pontos: PontoTelemetriaItem[]): PontoTelemetriaItem[] {
  if (!pontos || pontos.length <= 1) return pontos || [];

  const resultado: PontoTelemetriaItem[] = [];

  // Ordenação cronológica estrita ascendente antes de deduplicar e gravar
  const pontosOrdenados = [...pontos].sort((a, b) => {
    const tA = a.capturadoEm ? new Date(a.capturadoEm).getTime() : 0;
    const tB = b.capturadoEm ? new Date(b.capturadoEm).getTime() : 0;
    return tA - tB;
  });

  for (const ponto of pontosOrdenados) {
    const timeMs = ponto.capturadoEm ? new Date(ponto.capturadoEm).getTime() : Date.now();
    const lat = Number(ponto.latitude);
    const lng = Number(ponto.longitude);
    const vel = Number(ponto.velocidade || 0);
    const rpm = Number(ponto.rpm || 0);
    const ign = Boolean(ponto.ignicao);
    const sessaoStr = String(ponto.sessaoId || '');
    const veicStr = String(ponto.veiculoId || '');

    // Verifica se já existe um ponto similar na janela estrita ou se é uma duplicata redundante
    const indiceDuplicado = resultado.findIndex(existente => {
      const exTimeMs = existente.capturadoEm ? new Date(existente.capturadoEm).getTime() : 0;
      const exLat = Number(existente.latitude);
      const exLng = Number(existente.longitude);
      const exVel = Number(existente.velocidade || 0);
      const exRpm = Number(existente.rpm || 0);
      const exIgn = Boolean(existente.ignicao);
      const exSessaoStr = String(existente.sessaoId || '');
      const exVeicStr = String(existente.veiculoId || '');

      const mesmoVeicSessao = (exVeicStr === veicStr) && (exSessaoStr === sessaoStr);
      if (!mesmoVeicSessao) return false;

      const diffTempo = Math.abs(timeMs - exTimeMs);
      const diffLat = Math.abs(lat - exLat);
      const diffLng = Math.abs(lng - exLng);

      // Critério 0: Janela estrita de duplicidade (< 500 ms) ou timestamp idêntico na mesma coordenada
      if ((diffTempo < 500 || diffTempo === 0) && diffLat < 0.00003 && diffLng < 0.00003) {
        return true;
      }

      // Critério 1: Mesmo segundo (< 1200ms) e mesma coordenada (< 0.00003 graus)
      if (diffTempo < 1200 && diffLat < 0.00003 && diffLng < 0.00003) {
        return true;
      }

      // Critério 2: Leitura idêntica em repouso/sem variação em janela de até 2500ms
      if (diffTempo < 2500 && diffLat < 0.00001 && diffLng < 0.00001 && exVel === vel && Math.abs(exRpm - rpm) <= 20 && exIgn === ign) {
        return true;
      }

      return false;
    });

    if (indiceDuplicado >= 0) {
      const existente = resultado[indiceDuplicado];

      // Se o ponto novo tiver odometro_km ou distancia_percorrida_m > 0 e o existente for cópia zerada/incompleta, consolida
      const existenteEhZerado = (existente.odometroKm === null || existente.odometroKm === undefined) &&
        (existente.distanciaPercorridaM === null || existente.distanciaPercorridaM === undefined || Number(existente.distanciaPercorridaM) === 0);
      const novoEhConsolidado = (ponto.odometroKm !== null && ponto.odometroKm !== undefined) ||
        (ponto.distanciaPercorridaM !== null && ponto.distanciaPercorridaM !== undefined && Number(ponto.distanciaPercorridaM) > 0);

      if (existenteEhZerado && novoEhConsolidado) {
        resultado[indiceDuplicado] = {
          ...existente,
          ...ponto,
          odometroKm: ponto.odometroKm,
          distanciaPercorridaM: ponto.distanciaPercorridaM,
          tensaoBateria: ponto.tensaoBateria ?? existente.tensaoBateria,
          temperaturaMotor: ponto.temperaturaMotor ?? existente.temperaturaMotor
        };
        continue;
      }

      const novoEhZerado = (ponto.odometroKm === null || ponto.odometroKm === undefined) &&
        (ponto.distanciaPercorridaM === null || ponto.distanciaPercorridaM === undefined || Number(ponto.distanciaPercorridaM) === 0);
      const existenteEhConsolidado = (existente.odometroKm !== null && existente.odometroKm !== undefined) ||
        (existente.distanciaPercorridaM !== null && existente.distanciaPercorridaM !== undefined && Number(existente.distanciaPercorridaM) > 0);

      if (novoEhZerado && existenteEhConsolidado) {
        resultado[indiceDuplicado] = {
          ...ponto,
          ...existente,
          tensaoBateria: existente.tensaoBateria ?? ponto.tensaoBateria,
          temperaturaMotor: existente.temperaturaMotor ?? ponto.temperaturaMotor
        };
        continue;
      }

      // Critério geral de desempate ponderado
      const pesoExistente = (existente.odometroKm !== null && existente.odometroKm !== undefined ? 3 : 0) +
                            (existente.distanciaPercorridaM !== null && existente.distanciaPercorridaM !== undefined && Number(existente.distanciaPercorridaM) > 0 ? 2 : 0) +
                            (existente.tensaoBateria !== null && existente.tensaoBateria !== undefined && Number(existente.tensaoBateria) > 0 ? 1 : 0) +
                            (existente.temperaturaMotor !== null && existente.temperaturaMotor !== undefined && Number(existente.temperaturaMotor) > 0 ? 1 : 0);
      const pesoNovo = (ponto.odometroKm !== null && ponto.odometroKm !== undefined ? 3 : 0) +
                       (ponto.distanciaPercorridaM !== null && ponto.distanciaPercorridaM !== undefined && Number(ponto.distanciaPercorridaM) > 0 ? 2 : 0) +
                       (ponto.tensaoBateria !== null && ponto.tensaoBateria !== undefined && Number(ponto.tensaoBateria) > 0 ? 1 : 0) +
                       (ponto.temperaturaMotor !== null && ponto.temperaturaMotor !== undefined && Number(ponto.temperaturaMotor) > 0 ? 1 : 0);

      if (pesoNovo > pesoExistente) {
        resultado[indiceDuplicado] = ponto;
      }
    } else {
      resultado.push(ponto);
    }
  }

  return resultado;
}

// Trava contra execuções concorrentes ou sobrepostas de gravação de lote no mesmo intervalo
let isGravandoLoteSupabaseEmProgresso = false;

// Memória em tempo de execução dos últimos pontos gravados no historico_posicoes (por veiculo_id / sessao_id)
// para blindar a inserção final contra duplicações consecutivas entre lotes diferentes
const ultimosPontosGravadosHistoricoMap = new Map<string, { timeMs: number; lat: number; lng: number; vel: number; rpm: number; ign: boolean }>();

/**
 * Gravação de Lote (Batch) de Pontos de Telemetria no Supabase a cada 30 segundos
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

    // Deduplicação estrita interna do lote
    const pontosUnicos = deduplicarPontosLoteEstrito(pontos);
    if (pontosUnicos.length === 0) return true;

    // Blindagem Final: filtra pontos que já coincidam com o último registro persistido no banco da mesma viatura/sessão
    const pontosFiltradosFinal = pontosUnicos.filter(p => {
      const vKey = `${p.veiculoId || ''}_${p.sessaoId || ''}`;
      const timeMs = p.capturadoEm ? new Date(p.capturadoEm).getTime() : Date.now();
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

        // Se ocorreu em menos de 1000ms na mesma coordenada (< 0.00003 graus)
        if (diffTempo < 1000 && diffLat < 0.00003 && diffLng < 0.00003) {
          return false;
        }

        // Se está parado/sem variação em menos de 2500ms
        if (diffTempo < 2500 && diffLat < 0.00001 && diffLng < 0.00001 && vel === ultGravado.vel && Math.abs(rpm - ultGravado.rpm) <= 20 && ign === ultGravado.ign) {
          return false;
        }
      }

      ultimosPontosGravadosHistoricoMap.set(vKey, { timeMs, lat, lng, vel, rpm, ign });
      return true;
    });

    if (pontosFiltradosFinal.length === 0) return true;

    const rows = pontosFiltradosFinal.map(p => {
      const agoraIso = p.capturadoEm || new Date().toISOString();
      const tenantFinal = getTenantAtivoConsistente(p.tenantId || tenantPadraoLote);
      return {
        tenant_id: tenantFinal,
        sessao_id: p.sessaoId ? String(p.sessaoId) : null,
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

    const { error: insErr } = await supabase
      .from('historico_posicoes')
      .insert(rows);

    if (insErr) {
      console.warn('[SupabaseTelemetria] Erro ao gravar lote no historico_posicoes:', insErr);
      return false;
    }

    // Atualiza o snapshot do veículo com o último ponto do lote
    const ultPonto = pontos[pontos.length - 1];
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
          (window as any).NativeForegroundService.startService();
          console.log('[TelemetriaService] NativeForegroundService iniciado no APK Android.');

          // Configura contexto do veículo/sessão, odômetro base e chaves do Supabase para o envio 100% nativo em Java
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
              console.log(`[TelemetriaService] Contexto nativo configurado com odômetro base: ${odoBase} km e tenant: ${tenantAtivoJava}`);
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

          // Solicita exclusão de otimização de bateria se aplicável
          if ((window as any).NativeForegroundService.isIgnoringBatteryOptimizations && 
              !(window as any).NativeForegroundService.isIgnoringBatteryOptimizations()) {
            (window as any).NativeForegroundService.requestIgnoreBatteryOptimizations();
          }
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
          .in('status_sessao', ['em_andamento', 'ativo'])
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

    const payloadSessao: Record<string, any> = {
      status: 'finalizado',
      status_sessao: 'finalizada',
      finalizado_em: agoraIso,
      encerrado_em: agoraIso,
      distancia_final_m: distM,
      distancia_total_km: distKm,
      distancia_km: distKm,
      tempo_movimento_segundos: dadosExtras?.tempoMovimento || dadosExtras?.tempo_movimento_segundos || 0,
      tempo_parado_segundos: dadosExtras?.tempoParado || dadosExtras?.tempo_parado_segundos || 0,
      ...(dadosExtras || {})
    };

    if (idParaFechar) {
      const { error: erroSessao } = await supabase
        .from('sessoes_viatura')
        .update(payloadSessao)
        .eq('id', idParaFechar);

      if (erroSessao) {
        console.error('[ERRO SUPABASE] Falha ao fechar sessoes_viatura:', erroSessao);
      }
    } else {
      // Fallback em lote caso não tenha um ID específico: encerra qualquer sessão em andamento do veículo
      const { error: erroSessaoLote } = await supabase
        .from('sessoes_viatura')
        .update({
          status: 'finalizado',
          status_sessao: 'finalizada',
          finalizado_em: agoraIso,
          encerrado_em: agoraIso,
          distancia_final_m: distM,
          distancia_total_km: distKm
        })
        .eq('veiculo_id', String(veiculoId))
        .in('status_sessao', ['em_andamento', 'ativo']);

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
