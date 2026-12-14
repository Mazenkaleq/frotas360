import { PontoOfflineFila } from '../types';
import {
  gravarLoteTelemetriaSupabase,
  deduplicarPontosLoteEstrito,
  PontoTelemetriaItem,
  getTenantAtivoConsistente,
  telemetriaService,
  calcularHaversineMetros,
  montarDadosFechamentoSessao
} from './telemetriaService';
import { sqliteStorage } from './sqliteStorageService';
import { supabase, isSupabaseConfigured } from './supabaseClient';

export interface EventoSessaoOffline {
  evento_id: string;
  tipo: 'INICIO_SESSAO' | 'FIM_SESSAO';
  sessao: {
    id: string;
    veiculo_id?: string | number | null;
    motorista_id?: string | number | null;
    tenant_id?: string | number | null;
    iniciada_em?: string | null;
    encerrada_em?: string | null;
    odometro_inicial?: number | null;
    odometro_final?: number | null;
    distancia_gps_m?: number | null;
    distancia_obd_m?: number | null;
    distancia_final_m?: number | null;
    tempo_movimento_segundos?: number | null;
    tempo_parado_segundos?: number | null;
    consumo_combustivel_estimado?: number | null;
    qualidade_medicao?: string | null;
    dados_fechamento?: Record<string, any> | null;
    status?: string | null;
  };
  criado_em: string;
}

/**
 * Fila Offline 100% SQLite Nativo (Capacitor) com sincronização em lote para o Supabase.
 * Mantém buffer volátil em memória apenas quando executado fora do APK Android.
 */
export class TelemetriaQueueService {
  private static instance: TelemetriaQueueService;
  private sincronizando: boolean = false;
  private drenandoLotes: boolean = false;
  private syncInterval: any = null;
  private sessoesConfirmadasSupabase: Set<string> = new Set();
  private filaMemoriaPontos: PontoOfflineFila[] = [];
  private filaMemoriaEventosSessao: EventoSessaoOffline[] = [];

  private constructor() {
    this.init();
    this.iniciarSincronizadorBackground();
  }

  public static getInstance(): TelemetriaQueueService {
    if (!TelemetriaQueueService.instance) {
      TelemetriaQueueService.instance = new TelemetriaQueueService();
    }
    return TelemetriaQueueService.instance;
  }

  private async init(): Promise<void> {
    try {
      await sqliteStorage.init();
    } catch (err) {
      console.warn('[TelemetriaQueue] Inicialização da camada SQLite:', err);
    }
  }

  /**
   * Enfileira eventos de ciclo de vida da sessão (INICIO_SESSAO / FIM_SESSAO) exclusivamente no SQLite nativo
   * (eventos_sessao_queue + sessoes_locais) para garantir criação/atualização em `sessoes_viatura`
   * antes do flush de `historico_posicoes` ao reconectar.
   */
  public async enfileirarEventoSessao(params: {
    tipo: 'INICIO_SESSAO' | 'FIM_SESSAO';
    sessao: EventoSessaoOffline['sessao'];
    criado_em?: string;
  }): Promise<void> {
    if (!params?.sessao?.id) return;
    const agoraIso = params.criado_em || new Date().toISOString();
    const sessaoIdStr = String(params.sessao.id);
    const evento: EventoSessaoOffline = {
      evento_id: `${params.tipo}_${sessaoIdStr}`,
      tipo: params.tipo,
      sessao: {
        ...params.sessao,
        id: sessaoIdStr,
        tenant_id: getTenantAtivoConsistente(params.sessao.tenant_id),
        status: params.tipo === 'FIM_SESSAO' ? 'FINALIZADA' : (params.sessao.status || 'EM_ANDAMENTO')
      },
      criado_em: agoraIso
    };

    if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
      try {
        await sqliteStorage.enfileirarEventoSessao({
          evento_id: evento.evento_id,
          tipo: evento.tipo,
          sessao_id: sessaoIdStr,
          payload_json: JSON.stringify(evento.sessao),
          criado_em: agoraIso
        });

        if (params.tipo === 'INICIO_SESSAO' && params.sessao.veiculo_id) {
          await sqliteStorage.salvarSessaoLocal({
            id: sessaoIdStr,
            veiculo_id: params.sessao.veiculo_id,
            motorista_id: params.sessao.motorista_id || '',
            tenant_id: getTenantAtivoConsistente(params.sessao.tenant_id),
            iniciada_em: params.sessao.iniciada_em || agoraIso,
            odometro_inicial: Number(params.sessao.odometro_inicial || 0)
          });
        } else if (params.tipo === 'FIM_SESSAO') {
          await sqliteStorage.encerrarSessaoLocal(
            sessaoIdStr,
            params.sessao.encerrada_em || agoraIso,
            params.sessao.odometro_final !== undefined && params.sessao.odometro_final !== null
              ? Number(params.sessao.odometro_final)
              : undefined,
            {
              distancia_gps_m: params.sessao.distancia_gps_m !== undefined && params.sessao.distancia_gps_m !== null
                ? Number(params.sessao.distancia_gps_m)
                : undefined,
              distancia_obd_m: params.sessao.distancia_obd_m !== undefined && params.sessao.distancia_obd_m !== null
                ? Number(params.sessao.distancia_obd_m)
                : undefined,
              distancia_final_m: params.sessao.distancia_final_m !== undefined && params.sessao.distancia_final_m !== null
                ? Number(params.sessao.distancia_final_m)
                : undefined
            }
          );
        }
        return;
      } catch (eSql) {
        console.warn('[TelemetriaQueue] Falha ao gravar evento de sessão no SQLite:', eSql);
      }
    }

    // Buffer em memória somente fora da plataforma nativa Android
    const idxExistente = this.filaMemoriaEventosSessao.findIndex(e => e.evento_id === evento.evento_id);
    if (idxExistente >= 0) {
      this.filaMemoriaEventosSessao[idxExistente] = evento;
    } else {
      this.filaMemoriaEventosSessao.push(evento);
    }
  }

  private async obterEventosSessaoPendentes(): Promise<EventoSessaoOffline[]> {
    if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
      try {
        const rows = await sqliteStorage.obterEventosSessaoPendentes();
        return rows.map((r) => {
          let parsedSessao: EventoSessaoOffline['sessao'] = { id: r.sessao_id };
          try {
            parsedSessao = JSON.parse(r.payload_json);
          } catch {}
          return {
            evento_id: r.evento_id,
            tipo: r.tipo,
            sessao: { ...parsedSessao, id: String(parsedSessao?.id || r.sessao_id) },
            criado_em: r.criado_em
          };
        });
      } catch {
        return [];
      }
    }

    return [...this.filaMemoriaEventosSessao].sort((a, b) => {
      if (a.tipo !== b.tipo && a.sessao?.id === b.sessao?.id) {
        return a.tipo === 'INICIO_SESSAO' ? -1 : 1;
      }
      return new Date(a.criado_em).getTime() - new Date(b.criado_em).getTime();
    });
  }

  private async deletarEventoSessaoConfirmado(eventoId: string): Promise<void> {
    if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
      await sqliteStorage.deletarEventoSessaoSincronizado(eventoId).catch(() => {});
    }
    this.filaMemoriaEventosSessao = this.filaMemoriaEventosSessao.filter(e => e.evento_id !== eventoId);
  }

  /**
   * Adiciona um ponto à fila local exclusiva no SQLite nativo.
   * Resolve automaticamente sessao_id ativo, calcula distância/velocidade fallback,
   * blinda monotonicidade do odômetro por veículo (sem regressão espúria) e
   * aplica pré-filtro estrito por (veiculo_id + segundo UTC).
   */
  private ultimoPontoPorVeiculoMap = new Map<string, { timeMs: number; segundoUtc: number; lat: number; lng: number; vel: number; rpm: number; sessaoId: string; odoKm: number | null; distM: number | null }>();

  public async enfileirarPonto(ponto: PontoOfflineFila): Promise<void> {
    const capturadoIso = ponto.capturado_em || new Date().toISOString();
    const timeMs = new Date(capturadoIso).getTime();
    const timeMsValido = Number.isFinite(timeMs) ? timeMs : Date.now();
    const segundoUtc = Math.floor(timeMsValido / 1000);
    const lat = Number(ponto.latitude);
    const lng = Number(ponto.longitude);
    const veicStr = String(ponto.veiculo_id || '');
    let sessaoStr = String(ponto.sessao_id || '').trim();

    // Associa sessao_id automaticamente se houver turno ativo para esta viatura
    if (!sessaoStr && veicStr) {
      try {
        if (typeof localStorage !== 'undefined') {
          const rawSess = localStorage.getItem('frotas360_sessao_ativa');
          if (rawSess) {
            const parsed = JSON.parse(rawSess);
            if (parsed?.id && String(parsed.veiculo_id || '') === veicStr) {
              sessaoStr = String(parsed.id);
            }
          }
        }
      } catch {}
      if (!sessaoStr && sqliteStorage.isAvailable()) {
        try {
          const sessLocal = await sqliteStorage.obterSessaoAtivaLocal();
          if (sessLocal?.id && String(sessLocal.veiculo_id) === veicStr) {
            sessaoStr = String(sessLocal.id);
          }
        } catch {}
      }
    }

    let vel = Number(ponto.velocidade || 0);
    let rpm = Number(ponto.rpm || 0);
    let odoKm = ponto.odometro_km !== undefined && ponto.odometro_km !== null ? Number(ponto.odometro_km) : null;
    let distM = ponto.distancia_percorrida_m !== undefined && ponto.distancia_percorrida_m !== null ? Number(ponto.distancia_percorrida_m) : null;

    const ultimoVeic = this.ultimoPontoPorVeiculoMap.get(veicStr) || null;

    // Enriquecimento cinemático e blindagem de monotonicidade do odômetro por veículo
    if (ultimoVeic) {
      const deltaMs = timeMsValido - ultimoVeic.timeMs;
      const deltaSec = deltaMs / 1000;
      const mesmaSessaoOuSemSessao = !sessaoStr || !ultimoVeic.sessaoId || ultimoVeic.sessaoId === sessaoStr;
      const deltaDist = (ultimoVeic.lat !== 0 || ultimoVeic.lng !== 0) && (lat !== 0 || lng !== 0)
        ? calcularHaversineMetros(ultimoVeic.lat, ultimoVeic.lng, lat, lng)
        : 0;

      if (mesmaSessaoOuSemSessao && (distM === null || distM <= 0) && deltaDist >= 2 && deltaDist <= 1500) {
        if (deltaSec <= 0 || deltaSec > 180 || (deltaDist / deltaSec) <= 50) {
          distM = Number(deltaDist.toFixed(2));
        }
      }

      if (mesmaSessaoOuSemSessao && vel < 1.5 && deltaSec >= 0.5 && deltaSec <= 30 && deltaDist >= 2) {
        const velEst = Math.min(140, (deltaDist / deltaSec) * 3.6);
        if (velEst >= 1.5) {
          vel = Math.round(velEst);
        }
      }

      // Nunca permite regressão de odômetro abaixo do último odômetro válido do veículo
      if (ultimoVeic.odoKm !== null && ultimoVeic.odoKm > 0) {
        const incKm = (distM && distM > 0) ? distM / 1000 : 0;
        const minimoMonotonico = Number((ultimoVeic.odoKm + incKm).toFixed(2));
        if (odoKm === null || odoKm <= 0 || odoKm < ultimoVeic.odoKm) {
          odoKm = minimoMonotonico;
        }
      }
    }

    if (rpm <= 0 && vel >= 2) {
      rpm = Math.min(4500, Math.round(900 + vel * 38));
    }

    const metricasLocais = telemetriaService.calcularMetricas({
      maf_gs: ponto.maf_gs && ponto.maf_gs > 0 ? ponto.maf_gs : undefined,
      velocidade_kmh: vel,
      rpm,
      temperatura_motor: ponto.temperatura_motor && ponto.temperatura_motor > 0 ? ponto.temperatura_motor : undefined,
      nivel_combustivel_pct: ponto.nivel_combustivel && ponto.nivel_combustivel > 0 ? ponto.nivel_combustivel : undefined,
      tensao_bateria_v: ponto.tensao_bateria && ponto.tensao_bateria > 0 ? ponto.tensao_bateria : undefined,
      ignicao: Boolean(ponto.ignicao) || vel >= 1.5 || rpm > 0
    });

    // Descarte prévio estrito por (veiculo_id + segundo UTC) ou coordenada idêntica < 1s
    if (ultimoVeic) {
      const diffTempo = Math.abs(timeMsValido - ultimoVeic.timeMs);
      const diffLat = Math.abs(lat - ultimoVeic.lat);
      const diffLng = Math.abs(lng - ultimoVeic.lng);
      const mesmoSegundoUtc = ultimoVeic.segundoUtc === segundoUtc;

      if (mesmoSegundoUtc) {
        const novoMaisCompleto =
          (Boolean(sessaoStr) && !ultimoVeic.sessaoId) ||
          ((odoKm || 0) > (ultimoVeic.odoKm || 0)) ||
          ((distM || 0) > (ultimoVeic.distM || 0));
        if (!novoMaisCompleto) {
          return;
        }
      }

      if (diffLat < 0.00003 && diffLng < 0.00003) {
        if (diffTempo < 1000 && Math.abs(vel - ultimoVeic.vel) <= 1 && Math.abs(rpm - ultimoVeic.rpm) <= 20) {
          return;
        }
      }
    }

    // Atualiza referência apenas se o timestamp for >= último gravado (ou primeira entrada)
    if (!ultimoVeic || timeMsValido >= ultimoVeic.timeMs) {
      this.ultimoPontoPorVeiculoMap.set(veicStr, {
        timeMs: timeMsValido,
        segundoUtc,
        lat,
        lng,
        vel,
        rpm,
        sessaoId: sessaoStr || ultimoVeic?.sessaoId || '',
        odoKm: Math.max(ultimoVeic?.odoKm || 0, odoKm || 0) || null,
        distM
      });
    }

    const pontoComStatus: PontoOfflineFila = {
      ...ponto,
      sessao_id: sessaoStr || ponto.sessao_id,
      capturado_em: capturadoIso,
      tenant_id: getTenantAtivoConsistente(ponto.tenant_id),
      velocidade: vel,
      rpm,
      distancia_percorrida_m: distM !== null ? distM : 0,
      odometro_km: odoKm !== null ? odoKm : ponto.odometro_km,
      consumo_lh: ponto.consumo_lh ?? metricasLocais.consumo_lh,
      km_l: ponto.km_l ?? metricasLocais.km_l,
      sync_status: ponto.sync_status || 'pendente'
    };

    if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
      try {
        await sqliteStorage.enfileirarPonto(pontoComStatus);
        return;
      } catch (err) {
        console.warn('[TelemetriaQueue] Falha ao enfileirar ponto no SQLite nativo:', err);
      }
    }

    // Buffer volátil em memória somente fora do APK Android (sem IndexedDB)
    this.filaMemoriaPontos.push(pontoComStatus);
  }

  /**
   * Obtém os pontos pendentes da fila SQLite (ordenados por captura)
   */
  public async obterPontosPendentes(limite: number = 50): Promise<PontoOfflineFila[]> {
    if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
      try {
        const pontosSqlite = await sqliteStorage.obterPontosPendentes(limite);
        return pontosSqlite || [];
      } catch (err) {
        console.warn('[TelemetriaQueue] Erro ao ler pendentes do SQLite:', err);
        return [];
      }
    }

    const ordenados = [...this.filaMemoriaPontos].sort(
      (a, b) => new Date(a.capturado_em).getTime() - new Date(b.capturado_em).getTime()
    );
    return ordenados.slice(0, limite);
  }

  /**
   * Deleta pontos sincronizados em lote de forma atômica no SQLite
   */
  public async deletarPontosSincronizados(ids: (number | string)[]): Promise<void> {
    if (!ids || ids.length === 0) return;

    if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
      try {
        await sqliteStorage.deletarPontosSincronizados(ids);
      } catch (err) {
        console.warn('[TelemetriaQueue] Falha ao deletar pontos do SQLite:', err);
      }
    }

    const idSet = new Set(ids.map(String));
    this.filaMemoriaPontos = this.filaMemoriaPontos.filter(p => !idSet.has(String(p.id)));
  }

  /**
   * Faz upsert de uma sessão local/offline em `sessoes_viatura` preservando distâncias maiores já gravadas no Supabase
   * e garantindo `distancia_gps_m`, `distancia_obd_m`, `distancia_final_m` e `encerrado_em`.
   */
  private async upsertSessaoOfflineNoSupabase(
    sessao: {
      id: string;
      veiculo_id?: string | number | null;
      motorista_id?: string | number | null;
      tenant_id?: string | number | null;
      iniciada_em?: string | null;
      encerrada_em?: string | null;
      odometro_inicial?: number | null;
      odometro_final?: number | null;
      distancia_gps_m?: number | null;
      distancia_obd_m?: number | null;
      distancia_final_m?: number | null;
      tempo_movimento_segundos?: number | null;
      tempo_parado_segundos?: number | null;
      consumo_combustivel_estimado?: number | null;
      qualidade_medicao?: string | null;
      dados_fechamento?: Record<string, any> | null;
      status?: string | null;
    },
    distanciaPontosFilaM: number = 0
  ): Promise<boolean> {
    if (!isSupabaseConfigured || !supabase || !sessao?.id) return false;

    const sessaoIdStr = String(sessao.id);
    const tenantFinal = getTenantAtivoConsistente(sessao.tenant_id);
    const statusNorm = String(sessao.status || '').toUpperCase();
    const ehFinalizada = statusNorm === 'FINALIZADA' || statusNorm === 'ENCERRADA' || statusNorm === 'FINALIZADO' || Boolean(sessao.encerrada_em);
    const iniciadoIso = sessao.iniciada_em || new Date().toISOString();
    const fimIso = ehFinalizada ? (sessao.encerrada_em || new Date().toISOString()) : null;

    const odoIni = Number(sessao.odometro_inicial || 0);
    const odoFim = sessao.odometro_final !== null && sessao.odometro_final !== undefined
      ? Number(sessao.odometro_final)
      : null;
    const distDeltaOdoM = (odoFim !== null && odoFim > odoIni) ? Math.round((odoFim - odoIni) * 1000) : 0;
    const distFilaM = Math.max(0, Math.round(Number(distanciaPontosFilaM || 0)));

    let distGpsM = Math.max(Math.round(Number(sessao.distancia_gps_m || 0)), distDeltaOdoM, distFilaM);
    let distObdM = Math.max(0, Math.round(Number(sessao.distancia_obd_m || 0)));
    let distFinalM = Math.max(Math.round(Number(sessao.distancia_final_m || 0)), distObdM, distGpsM);

    // Consulta existente no Supabase para nunca zerar distâncias já persistidas e preservar metadados obrigatórios
    let existente: any = null;
    try {
      const { data } = await supabase
        .from('sessoes_viatura')
        .select('id, veiculo_id, motorista_id, tenant_id, iniciado_em, hodometro_inicial, distancia_gps_m, distancia_obd_m, distancia_final_m, dados_fechamento')
        .eq('id', sessaoIdStr)
        .maybeSingle();
      existente = data || null;
    } catch {}

    if (existente) {
      distGpsM = Math.max(distGpsM, Math.round(Number(existente.distancia_gps_m || 0)));
      distObdM = Math.max(distObdM, Math.round(Number(existente.distancia_obd_m || 0)));
      distFinalM = Math.max(distFinalM, Math.round(Number(existente.distancia_final_m || 0)), distObdM, distGpsM);
    }

    const veiculoIdFinal = sessao.veiculo_id
      ? String(sessao.veiculo_id)
      : (existente?.veiculo_id ? String(existente.veiculo_id) : null);

    // Sem veiculo_id e sem registro prévio no Supabase, não é possível criar linha válida
    if (!veiculoIdFinal) return false;

    const distTotalKm = Number((distFinalM / 1000).toFixed(2));
    const dadosFechMesclados = {
      ...(existente?.dados_fechamento && typeof existente.dados_fechamento === 'object' ? existente.dados_fechamento : {}),
      ...montarDadosFechamentoSessao(sessao.dados_fechamento)
    };

    // Payload 100% aderente às 18 colunas reais de public.sessoes_viatura (sem status, finalizado_em, km_final ou distancia_km)
    const upsertPayload: Record<string, any> = {
      id: sessaoIdStr,
      tenant_id: existente?.tenant_id || tenantFinal,
      veiculo_id: veiculoIdFinal,
      motorista_id: sessao.motorista_id
        ? String(sessao.motorista_id)
        : (existente?.motorista_id ? String(existente.motorista_id) : null),
      iniciado_em: existente?.iniciado_em || iniciadoIso,
      hodometro_inicial: existente?.hodometro_inicial !== undefined && existente?.hodometro_inicial !== null
        ? Number(existente.hodometro_inicial)
        : odoIni,
      status_sessao: ehFinalizada ? 'ENCERRADA' : 'ATIVA',
      distancia_gps_m: distGpsM,
      distancia_obd_m: distObdM,
      distancia_final_m: distFinalM,
      distancia_total_km: distTotalKm,
      qualidade_medicao: sessao.qualidade_medicao || (distObdM > 0 ? 'OBD2_BLUETOOTH' : 'PADRAO_GPS')
    };

    if (ehFinalizada && fimIso) {
      upsertPayload.encerrado_em = fimIso;
    }
    if (odoFim !== null && !isNaN(odoFim)) {
      upsertPayload.hodometro_final = odoFim;
    }
    if (sessao.tempo_movimento_segundos !== undefined && sessao.tempo_movimento_segundos !== null) {
      upsertPayload.tempo_movimento_segundos = Math.max(0, Math.round(Number(sessao.tempo_movimento_segundos)));
    }
    if (sessao.tempo_parado_segundos !== undefined && sessao.tempo_parado_segundos !== null) {
      upsertPayload.tempo_parado_segundos = Math.max(0, Math.round(Number(sessao.tempo_parado_segundos)));
    }
    if (sessao.consumo_combustivel_estimado !== undefined && sessao.consumo_combustivel_estimado !== null) {
      upsertPayload.consumo_combustivel_estimado = Number(Number(sessao.consumo_combustivel_estimado).toFixed(2));
    }
    if (Object.keys(dadosFechMesclados).length > 0) {
      upsertPayload.dados_fechamento = dadosFechMesclados;
    }

    const { error: sessErr } = await supabase
      .from('sessoes_viatura')
      .upsert([upsertPayload], { onConflict: 'id' });

    if (sessErr) {
      console.error(`[TelemetriaQueue] Falha no upsert da sessão ${sessaoIdStr} no Supabase:`, {
        code: sessErr.code,
        message: sessErr.message,
        details: sessErr.details,
        hint: sessErr.hint
      });
      return false;
    }

    this.sessoesConfirmadasSupabase.add(sessaoIdStr);
    if (this.sessoesConfirmadasSupabase.size > 500) {
      const firstKey = this.sessoesConfirmadasSupabase.values().next().value;
      if (firstKey) this.sessoesConfirmadasSupabase.delete(firstKey);
    }
    return true;
  }

  /**
   * Garante que todas as sessões referenciadas nos lotes de pontos existam em `sessoes_viatura`
   * ANTES de inserir registros em `historico_posicoes`.
   */
  private async garantirSessoesDosPontosNoSupabase(pontos: PontoOfflineFila[]): Promise<Map<string, number>> {
    const somaDistPorSessao = new Map<string, number>();
    const contextoPorSessao = new Map<string, {
      id: string;
      veiculo_id: string | number;
      motorista_id?: string | number | null;
      tenant_id?: string | number | null;
      iniciada_em: string;
      odometro_inicial?: number;
      odometro_final?: number;
    }>();

    for (const p of pontos) {
      if (!p.sessao_id) continue;
      const sId = String(p.sessao_id);
      const distItem = Number(p.distancia_percorrida_m || 0);
      if (distItem > 0) {
        somaDistPorSessao.set(sId, (somaDistPorSessao.get(sId) || 0) + distItem);
      }

      const odoItem = p.odometro_km !== undefined && p.odometro_km !== null ? Number(p.odometro_km) : undefined;
      const atual = contextoPorSessao.get(sId);
      if (!atual) {
        contextoPorSessao.set(sId, {
          id: sId,
          veiculo_id: p.veiculo_id,
          motorista_id: p.motorista_id || null,
          tenant_id: p.tenant_id || undefined,
          iniciada_em: p.capturado_em || new Date().toISOString(),
          odometro_inicial: odoItem,
          odometro_final: odoItem
        });
      } else {
        if (odoItem !== undefined) {
          if (atual.odometro_inicial === undefined) atual.odometro_inicial = odoItem;
          atual.odometro_final = odoItem;
        }
        if (p.capturado_em && p.capturado_em < atual.iniciada_em) {
          atual.iniciada_em = p.capturado_em;
        }
      }
    }

    if (!isSupabaseConfigured || !supabase) return somaDistPorSessao;

    for (const [sId, ctx] of contextoPorSessao.entries()) {
      if (this.sessoesConfirmadasSupabase.has(sId)) continue;

      let sessaoLocal: any = null;
      if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
        try {
          sessaoLocal = await sqliteStorage.obterSessaoLocalPorId(sId);
        } catch {}
      }

      const ok = await this.upsertSessaoOfflineNoSupabase(
        {
          id: sId,
          veiculo_id: sessaoLocal?.veiculo_id || ctx.veiculo_id,
          motorista_id: sessaoLocal?.motorista_id || ctx.motorista_id || null,
          tenant_id: sessaoLocal?.tenant_id || ctx.tenant_id,
          iniciada_em: sessaoLocal?.iniciada_em || ctx.iniciada_em,
          encerrada_em: sessaoLocal?.encerrada_em || null,
          odometro_inicial: sessaoLocal?.odometro_inicial ?? ctx.odometro_inicial ?? 0,
          odometro_final: sessaoLocal?.odometro_final ?? ctx.odometro_final ?? null,
          distancia_gps_m: sessaoLocal?.distancia_gps_m ?? null,
          distancia_obd_m: sessaoLocal?.distancia_obd_m ?? null,
          distancia_final_m: sessaoLocal?.distancia_final_m ?? null,
          status: sessaoLocal?.status || 'EM_ANDAMENTO'
        },
        somaDistPorSessao.get(sId) || 0
      );

      if (ok && sessaoLocal && sessaoLocal.sync_status === 'PENDING' && sqliteStorage.isAvailable()) {
        await sqliteStorage.marcarSessaoSincronizada(sId).catch(() => {});
      }
    }

    return somaDistPorSessao;
  }

  /**
   * Sincronizador em lote com o Supabase com preservação de ordem cronológica
   */
  public async descarregarParaSupabase(): Promise<boolean> {
    if (this.sincronizando) return false;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

    try {
      this.sincronizando = true;

      // Carrega previamente o próximo lote de pontos pendentes para somar distâncias por sessão e garantir
      // que todas as sessões (abertas/finalizadas offline ou referenciadas pelos lotes) existam em sessoes_viatura ANTES de historico_posicoes
      const pendentes = await this.obterPontosPendentes(50);
      const somaDistPorSessao = await this.garantirSessoesDosPontosNoSupabase(pendentes || []);

      // 0. Drena eventos de ciclo de vida de sessão (INICIO_SESSAO / FIM_SESSAO) do SQLite ANTES de historico_posicoes
      let sincronizouEventoSessao = false;
      if (isSupabaseConfigured && supabase) {
        try {
          const eventosSessao = await this.obterEventosSessaoPendentes();
          for (const ev of eventosSessao) {
            const okEv = await this.upsertSessaoOfflineNoSupabase(
              ev.sessao,
              somaDistPorSessao.get(String(ev.sessao.id)) || 0
            );
            if (okEv) {
              await this.deletarEventoSessaoConfirmado(ev.evento_id);
              if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
                await sqliteStorage.marcarSessaoSincronizada(ev.sessao.id).catch(() => {});
              }
              sincronizouEventoSessao = true;
              console.info(`[TelemetriaQueue] Evento ${ev.tipo} da sessão ${ev.sessao.id} sincronizado do SQLite.`);
            }
          }
        } catch (evErr: any) {
          console.warn('[TelemetriaQueue] Aviso ao drenar eventos de sessão do SQLite:', evErr?.message || evErr);
        }
      }

      // 1. Sincroniza todas as sessões locais pendentes (EM_ANDAMENTO e FINALIZADA) via upsert em sessoes_viatura
      if (sqliteStorage.isAvailable() && isSupabaseConfigured && supabase) {
        try {
          const sessoesPendentes = await sqliteStorage.obterSessoesPendentesSincronizacao();
          if (sessoesPendentes && sessoesPendentes.length > 0) {
            for (const s of sessoesPendentes) {
              const okSessao = await this.upsertSessaoOfflineNoSupabase(
                s,
                somaDistPorSessao.get(String(s.id)) || 0
              );

              if (okSessao) {
                await sqliteStorage.marcarSessaoSincronizada(s.id);
                console.info(`[TelemetriaQueue] Sessão offline ${s.id} sincronizada via upsert em sessoes_viatura.`);
              }
            }
          }
        } catch (sErr: any) {
          const errDetail = sErr?.message || JSON.stringify(sErr);
          console.warn(`[TelemetriaQueue] Erro ao processar sessoes pendentes do SQLite: ${errDetail}`);
        }
      }

      // 2. Sincroniza pontos pendentes de pontos_trajeto (garantindo a sessão pai no Supabase antes de inserir)
      let sincronizouPontosTrajeto = false;
      if (sqliteStorage.isAvailable() && isSupabaseConfigured && supabase) {
        try {
          const pontosTrajeto = await sqliteStorage.obterPontosTrajetoPendentes(50);
          if (pontosTrajeto && pontosTrajeto.length > 0) {
            const tenantAtivoFila = getTenantAtivoConsistente();

            // Garante via upsert qualquer sessão referenciada por pontos_trajeto antes do batch insert
            const sessoesTrajetoIds = Array.from(new Set(pontosTrajeto.map(pt => String(pt.sessao_id || '')).filter(Boolean)));
            const veicPorSessao = new Map<string, string>();
            const tenantPorSessao = new Map<string, string>();
            for (const sId of sessoesTrajetoIds) {
              const sessLocal = await sqliteStorage.obterSessaoLocalPorId(sId).catch(() => null);
              if (sessLocal?.tenant_id) {
                tenantPorSessao.set(sId, String(sessLocal.tenant_id));
              }
              if (sessLocal?.veiculo_id) {
                veicPorSessao.set(sId, String(sessLocal.veiculo_id));
                if (!this.sessoesConfirmadasSupabase.has(sId)) {
                  const okSess = await this.upsertSessaoOfflineNoSupabase(sessLocal, somaDistPorSessao.get(sId) || 0);
                  if (okSess && sessLocal.sync_status === 'PENDING') {
                    await sqliteStorage.marcarSessaoSincronizada(sId).catch(() => {});
                  }
                }
              }
            }

            const trajetoBatch: PontoTelemetriaItem[] = pontosTrajeto.map(pt => {
              const sKey = String(pt.sessao_id || '');
              return {
                sessaoId: pt.sessao_id,
                veiculoId: veicPorSessao.get(sKey) || pt.sessao_id,
                tenantId: tenantPorSessao.get(sKey) || tenantAtivoFila,
                latitude: Number(pt.latitude),
                longitude: Number(pt.longitude),
                velocidade: 0,
                rpm: 0,
                ignicao: 1,
                eventoTipo: 'TRAJETO_OFFLINE',
                capturadoEm: pt.criado_em
              };
            });

            const okTrajeto = await gravarLoteTelemetriaSupabase(trajetoBatch);
            if (okTrajeto) {
              const trajetoIds = pontosTrajeto.map(p => Number(p.id));
              await sqliteStorage.marcarPontosTrajetoSincronizados(trajetoIds);
              sincronizouPontosTrajeto = true;
              console.info(`[TelemetriaQueue] ${trajetoIds.length} pontos de pontos_trajeto sincronizados e purgados com sucesso.`);
            }
          }
        } catch (tErr: any) {
          const errDetail = tErr?.message || JSON.stringify(tErr);
          console.warn(`[TelemetriaQueue] Aviso ao sincronizar pontos_trajeto: ${errDetail}`);
        }
      }

      // 3. Sincroniza lote de posições pendentes da telemetria_queue (sessões já garantidas acima)
      if (!pendentes || pendentes.length === 0) return sincronizouPontosTrajeto || sincronizouEventoSessao;

      const ids = pendentes.map(p => p.id);

      // Marca como em processo de envio no SQLite
      if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
        await sqliteStorage.marcarComoSincronizando(ids);
      }

      const tenantAtivoFila = getTenantAtivoConsistente();
      const pontosBatch: PontoTelemetriaItem[] = deduplicarPontosLoteEstrito(pendentes.map(p => ({
        sessaoId: p.sessao_id,
        veiculoId: p.veiculo_id,
        tenantId: getTenantAtivoConsistente(p.tenant_id || tenantAtivoFila),
        latitude: p.latitude,
        longitude: p.longitude,
        velocidade: p.velocidade,
        rpm: p.rpm,
        ignicao: p.ignicao ? 1 : 0,
        distanciaPercorridaM: p.distancia_percorrida_m,
        odometroKm: p.odometro_km,
        precisaoGps: p.precisao_gps || p.precisao,
        tensaoBateria: p.tensao_bateria,
        temperaturaMotor: p.temperatura_motor,
        rumo: p.rumo,
        capturadoEm: p.capturado_em
      })));

      const sucesso = await gravarLoteTelemetriaSupabase(pontosBatch);
      if (sucesso) {
        // Regra de retenção: remove itens confirmados para liberar espaço
        await this.deletarPontosSincronizados(ids);
        let restantes = 0;
        try {
          if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
            restantes = await sqliteStorage.contarPontosPendentes();
          }
        } catch {}
        console.info(`[Frotas360_Sync] Lote sincronizado | enviados=${pendentes.length} | restantes=${restantes}`);
        return true;
      } else {
        if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
          await sqliteStorage.marcarComoErro(ids, 'Falha no endpoint Supabase');
        }
        let pendentesTotal = pendentes.length;
        try {
          if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
            pendentesTotal = await sqliteStorage.contarPontosPendentes();
          }
        } catch {}
        console.warn(`[Frotas360_Sync] Falha no Supabase: pontos retidos na fila local SQLite | pendentes=${pendentesTotal}`);
        return false;
      }
    } catch (e: any) {
      const errDetail = e?.message || JSON.stringify(e);
      let pendentesTotal = 0;
      try {
        if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
          pendentesTotal = await sqliteStorage.contarPontosPendentes();
        }
      } catch {}
      console.warn(`[Frotas360_Sync] Erro de rede/sincronização: ${errDetail} | pendentes=${pendentesTotal}`);
      return false;
    } finally {
      this.sincronizando = false;
    }
  }

  /**
   * Drena múltiplos lotes sequencialmente (até maxLotes por ciclo) sem aguardar intervalo de 5s entre cada lote.
   * Quando reabilitarErros=true, restaura itens em ERROR/SYNCING para PENDING com tentativas=0 antes de drenar.
   */
  public async drenarTodosOsLotes(reabilitarErros: boolean = false, maxLotes: number = 20): Promise<void> {
    if (this.drenandoLotes) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    this.drenandoLotes = true;
    try {
      if (reabilitarErros && sqliteStorage.isAvailable() && !this.sincronizando) {
        try {
          await sqliteStorage.reabilitarPontosComErro();
        } catch (errReab) {
          console.warn('[TelemetriaQueue] Falha ao reabilitar pontos em ERROR no SQLite:', errReab);
        }
      }

      let lotesProcessados = 0;
      while (lotesProcessados < maxLotes) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) break;
        const enviouLote = await this.descarregarParaSupabase();
        if (!enviouLote) break;
        lotesProcessados++;
      }
    } finally {
      this.drenandoLotes = false;
    }
  }

  /**
   * Acionado imediatamente ao reconectar rede ou retornar ao primeiro plano online
   */
  public async drenarFilaCompletaAoReconectar(): Promise<void> {
    return this.drenarTodosOsLotes(true, 20);
  }

  /**
   * Inicia sincronizador em background contínuo com gatilhos imediatos de reconexão e retorno ao primeiro plano
   */
  public iniciarSincronizadorBackground(): void {
    if (this.syncInterval) return;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log('[TelemetriaQueue] Conexão restabelecida. Reabilitando erros e drenando fila offline para o Supabase...');
        this.drenarFilaCompletaAoReconectar().catch(() => {});
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && (typeof navigator === 'undefined' || navigator.onLine)) {
          console.log('[TelemetriaQueue] App em primeiro plano online. Disparando drenagem de fila offline...');
          this.drenarFilaCompletaAoReconectar().catch(() => {});
        }
      });
    }

    this.syncInterval = setInterval(() => {
      this.drenarTodosOsLotes(false, 20).catch(() => {});
    }, 5000);
  }

  /**
   * Limpa fila total no SQLite nativo
   */
  public async limparTodaFila(): Promise<void> {
    if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
      await sqliteStorage.limparTodaFila();
    }
    this.filaMemoriaPontos = [];
    this.filaMemoriaEventosSessao = [];
  }

  /**
   * Retorna a quantidade de itens pendentes no SQLite nativo
   */
  public async contarPontosPendentes(): Promise<number> {
    if (!sqliteStorage.isAvailable()) {
      await sqliteStorage.init().catch(() => false);
    }

    if (sqliteStorage.isAvailable()) {
      try {
        return await sqliteStorage.contarPontosPendentes();
      } catch {
        return 0;
      }
    }
    return this.filaMemoriaPontos.length;
  }
}

export const telemetriaQueue = TelemetriaQueueService.getInstance();
