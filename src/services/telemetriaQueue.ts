import { PontoOfflineFila } from '../types';
import {
  gravarLoteTelemetriaSupabase,
  deduplicarPontosLoteEstrito,
  PontoTelemetriaItem,
  getTenantAtivoConsistente,
  telemetriaService,
  calcularHaversineMetros
} from './telemetriaService';
import { sqliteStorage } from './sqliteStorageService';
import { supabase, isSupabaseConfigured } from './supabaseClient';

const DB_NAME = 'frotas360_telemetria_db';
const DB_VERSION = 2;
const STORE_NAME = 'fila_posicoes';
const SESSOES_STORE_NAME = 'fila_sessoes';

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
    status?: string | null;
  };
  criado_em: string;
}

export class TelemetriaQueueService {
  private static instance: TelemetriaQueueService;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private sincronizando: boolean = false;
  private drenandoLotes: boolean = false;
  private syncInterval: any = null;
  private migracaoConcluida: boolean = false;
  private sessoesConfirmadasSupabase: Set<string> = new Set();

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
      // 1. Inicializa SQLite Nativo (se estiver em plataforma Android)
      await sqliteStorage.init();

      // 2. Prepara IndexedDB como fallback e fonte para migração idempotente
      this.dbPromise = this.initIndexedDB();

      // 3. Executa migração idempotente de pontos não sincronizados do IndexedDB -> SQLite
      if (sqliteStorage.isAvailable()) {
        await this.migrarIndexedDbParaSqlite();
      }
    } catch (err) {
      console.warn('[TelemetriaQueue] Inicialização da camada de armazenamento:', err);
    }
  }

  private initIndexedDB(): Promise<IDBDatabase> {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      return Promise.reject(new Error('IndexedDB não suportado'));
    }

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(SESSOES_STORE_NAME)) {
          db.createObjectStore(SESSOES_STORE_NAME, { keyPath: 'evento_id' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  /**
   * Migração Segura e Idempotente: Transporta itens do IndexedDB para o SQLite nativo
   */
  private async migrarIndexedDbParaSqlite(): Promise<void> {
    if (this.migracaoConcluida || !this.dbPromise || !sqliteStorage.isAvailable()) return;

    try {
      const db = await this.dbPromise;
      const pontosIndexedDb: PontoOfflineFila[] = await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });

      if (pontosIndexedDb && pontosIndexedDb.length > 0) {
        console.log(`[TelemetriaQueue] Migrando ${pontosIndexedDb.length} pontos pendentes do IndexedDB para o SQLite nativo...`);
        for (const ponto of pontosIndexedDb) {
          await sqliteStorage.enfileirarPonto(ponto);
        }
        console.log('[TelemetriaQueue] Migração para SQLite concluída com sucesso.');
      }
      this.migracaoConcluida = true;
    } catch (migracaoErr) {
      console.warn('[TelemetriaQueue] Erro não-bloqueante na migração IndexedDB -> SQLite:', migracaoErr);
    }
  }

  /**
   * Enfileira eventos de ciclo de vida da sessão (INICIO_SESSAO / FIM_SESSAO) no IndexedDB e SQLite local
   * para garantir criação/atualização em `sessoes_viatura` antes do flush de `historico_posicoes` ao reconectar.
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

    // Garante também persistência no SQLite local quando disponível
    if (sqliteStorage.isAvailable()) {
      try {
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
      } catch (eSql) {
        console.warn('[TelemetriaQueue] Falha não-bloqueante ao espelhar evento de sessão no SQLite:', eSql);
      }
    }

    // Persistência durável no IndexedDB (`fila_sessoes`)
    try {
      if (!this.dbPromise) this.dbPromise = this.initIndexedDB();
      const db = await this.dbPromise;
      if (!db.objectStoreNames.contains(SESSOES_STORE_NAME)) return;
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SESSOES_STORE_NAME, 'readwrite');
        tx.objectStore(SESSOES_STORE_NAME).put(evento);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('[TelemetriaQueue] Falha ao enfileirar evento de sessão no IndexedDB:', err);
    }
  }

  private async obterEventosSessaoIndexedDb(): Promise<EventoSessaoOffline[]> {
    try {
      if (!this.dbPromise) this.dbPromise = this.initIndexedDB();
      const db = await this.dbPromise;
      if (!db.objectStoreNames.contains(SESSOES_STORE_NAME)) return [];
      return await new Promise<EventoSessaoOffline[]>((resolve) => {
        const tx = db.transaction(SESSOES_STORE_NAME, 'readonly');
        const req = tx.objectStore(SESSOES_STORE_NAME).getAll();
        req.onsuccess = () => {
          const lista: EventoSessaoOffline[] = req.result || [];
          lista.sort((a, b) => {
            if (a.tipo !== b.tipo && a.sessao?.id === b.sessao?.id) {
              return a.tipo === 'INICIO_SESSAO' ? -1 : 1;
            }
            return new Date(a.criado_em).getTime() - new Date(b.criado_em).getTime();
          });
          resolve(lista);
        };
        req.onerror = () => resolve([]);
      });
    } catch {
      return [];
    }
  }

  private async deletarEventoSessaoIndexedDb(eventoId: string): Promise<void> {
    try {
      if (!this.dbPromise) return;
      const db = await this.dbPromise;
      if (!db.objectStoreNames.contains(SESSOES_STORE_NAME)) return;
      await new Promise<void>((resolve) => {
        const tx = db.transaction(SESSOES_STORE_NAME, 'readwrite');
        tx.objectStore(SESSOES_STORE_NAME).delete(eventoId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {}
  }

  /**
   * Adiciona um ou mais pontos à fila local (SQLite se disponível, ou IndexedDB como fallback)
   * Calcula métricas localmente (velocidade fallback, distância delta, odômetro, consumo) antes de persistir
   * e aplica pré-filtro estrito por (sessao_id + segundo UTC).
   */
  private ultimoPontoEnfileirado: { timeMs: number; segundoUtc: number; lat: number; lng: number; vel: number; rpm: number; sessaoId?: string; odoKm?: number | null; distM?: number | null } | null = null;

  public async enfileirarPonto(ponto: PontoOfflineFila): Promise<void> {
    const timeMs = ponto.capturado_em ? new Date(ponto.capturado_em).getTime() : Date.now();
    const segundoUtc = Math.floor((Number.isFinite(timeMs) ? timeMs : Date.now()) / 1000);
    const lat = Number(ponto.latitude);
    const lng = Number(ponto.longitude);
    const sessaoStr = String(ponto.sessao_id || '');

    let vel = Number(ponto.velocidade || 0);
    let rpm = Number(ponto.rpm || 0);
    let odoKm = ponto.odometro_km !== undefined && ponto.odometro_km !== null ? Number(ponto.odometro_km) : null;
    let distM = ponto.distancia_percorrida_m !== undefined && ponto.distancia_percorrida_m !== null ? Number(ponto.distancia_percorrida_m) : null;

    // Enriquecimento cinemático e cálculo local offline antes de gravar no IndexedDB/SQLite
    if (this.ultimoPontoEnfileirado && String(this.ultimoPontoEnfileirado.sessaoId || '') === sessaoStr) {
      const deltaMs = timeMs - this.ultimoPontoEnfileirado.timeMs;
      const deltaSec = deltaMs / 1000;
      const deltaDist = calcularHaversineMetros(this.ultimoPontoEnfileirado.lat, this.ultimoPontoEnfileirado.lng, lat, lng);

      if ((distM === null || distM <= 0) && deltaDist >= 2 && deltaDist <= 1500) {
        distM = Number(deltaDist.toFixed(2));
      }

      if (vel < 1.5 && deltaSec >= 0.5 && deltaSec <= 30 && deltaDist >= 2) {
        const velEst = Math.min(140, (deltaDist / deltaSec) * 3.6);
        if (velEst >= 1.5) {
          vel = Math.round(velEst);
        }
      }

      if ((odoKm === null || odoKm <= 0) && this.ultimoPontoEnfileirado.odoKm && this.ultimoPontoEnfileirado.odoKm > 0) {
        const incKm = (distM && distM > 0) ? distM / 1000 : 0;
        odoKm = Number((this.ultimoPontoEnfileirado.odoKm + incKm).toFixed(2));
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

    // Descarte prévio por (sessao_id + segundo UTC) ou coordenada idêntica no mesmo segundo
    if (this.ultimoPontoEnfileirado) {
      const diffTempo = Math.abs(timeMs - this.ultimoPontoEnfileirado.timeMs);
      const diffLat = Math.abs(lat - this.ultimoPontoEnfileirado.lat);
      const diffLng = Math.abs(lng - this.ultimoPontoEnfileirado.lng);
      const mesmaSessao = String(this.ultimoPontoEnfileirado.sessaoId || '') === sessaoStr;
      const mesmoSegundoUtc = this.ultimoPontoEnfileirado.segundoUtc === segundoUtc;

      if (mesmaSessao && mesmoSegundoUtc) {
        const pontoEhConsolidado = (odoKm !== null && odoKm > 0) || (distM !== null && distM > 0);
        const anteriorEhZerado = (this.ultimoPontoEnfileirado.odoKm === null || this.ultimoPontoEnfileirado.odoKm === undefined) &&
                                (this.ultimoPontoEnfileirado.distM === null || this.ultimoPontoEnfileirado.distM === 0);
        // Só permite substituir/passar se o novo ponto for mais completo que um anterior zerado;
        // pacotes fantasmas/zerados no mesmo segundo UTC são descartados na origem.
        if (!(pontoEhConsolidado && anteriorEhZerado)) {
          return;
        }
      }

      if (mesmaSessao && diffLat < 0.00003 && diffLng < 0.00003) {
        // Janela < 1000 ms com velocidades/RPM equivalentes
        if (diffTempo < 1000 && Math.abs(vel - this.ultimoPontoEnfileirado.vel) <= 1 && Math.abs(rpm - this.ultimoPontoEnfileirado.rpm) <= 20) {
          return;
        }
      }
    }

    this.ultimoPontoEnfileirado = { timeMs, segundoUtc, lat, lng, vel, rpm, sessaoId: sessaoStr, odoKm, distM };

    const pontoComStatus: PontoOfflineFila = {
      ...ponto,
      tenant_id: getTenantAtivoConsistente(ponto.tenant_id),
      velocidade: vel,
      rpm,
      distancia_percorrida_m: distM !== null ? distM : 0,
      odometro_km: odoKm !== null ? odoKm : ponto.odometro_km,
      consumo_lh: ponto.consumo_lh ?? metricasLocais.consumo_lh,
      km_l: ponto.km_l ?? metricasLocais.km_l,
      sync_status: ponto.sync_status || 'pendente'
    };

    if (sqliteStorage.isAvailable()) {
      try {
        await sqliteStorage.enfileirarPonto(pontoComStatus);
        return;
      } catch (err) {
        console.warn('[TelemetriaQueue] Falha no SQLite nativo. Gravando via IndexedDB fallback:', err);
      }
    }

    // Fallback seguro via IndexedDB
    try {
      if (!this.dbPromise) this.dbPromise = this.initIndexedDB();
      const db = await this.dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(pontoComStatus);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('[TelemetriaQueue] Falha ao enfileirar ponto no IndexedDB fallback:', err);
    }
  }

  /**
   * Obtém os pontos pendentes da fila (ordenados por captura)
   */
  public async obterPontosPendentes(limite: number = 50): Promise<PontoOfflineFila[]> {
    if (sqliteStorage.isAvailable()) {
      try {
        const pontosSqlite = await sqliteStorage.obterPontosPendentes(limite);
        if (pontosSqlite && pontosSqlite.length > 0) {
          return pontosSqlite;
        }
      } catch (err) {
        console.warn('[TelemetriaQueue] Erro ao ler pendentes do SQLite:', err);
      }
    }

    // Fallback IndexedDB
    try {
      if (!this.dbPromise) this.dbPromise = this.initIndexedDB();
      const db = await this.dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const request = store.getAll(undefined, limite);
        request.onsuccess = () => {
          const resultado: PontoOfflineFila[] = request.result || [];
          resultado.sort((a, b) => new Date(a.capturado_em).getTime() - new Date(b.capturado_em).getTime());
          resolve(resultado);
        };
        request.onerror = () => reject(request.error);
      });
    } catch (err) {
      console.warn('[TelemetriaQueue] Falha ao obter pontos pendentes do IndexedDB:', err);
      return [];
    }
  }

  /**
   * Deleta pontos sincronizados em lote de forma atômica
   */
  public async deletarPontosSincronizados(ids: (number | string)[]): Promise<void> {
    if (!ids || ids.length === 0) return;

    if (sqliteStorage.isAvailable()) {
      try {
        await sqliteStorage.deletarPontosSincronizados(ids);
      } catch (err) {
        console.warn('[TelemetriaQueue] Falha ao deletar pontos do SQLite:', err);
      }
    }

    // Deleta também no IndexedDB para manter consistência absoluta
    try {
      if (this.dbPromise) {
        const db = await this.dbPromise;
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          ids.forEach(id => store.delete(id));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }
    } catch (idbErr) {
      // Ignora erro se já sincronizado
    }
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
      status?: string | null;
    },
    distanciaPontosFilaM: number = 0
  ): Promise<boolean> {
    if (!isSupabaseConfigured || !supabase || !sessao?.id) return false;

    const sessaoIdStr = String(sessao.id);
    const tenantFinal = getTenantAtivoConsistente(sessao.tenant_id);
    const ehFinalizada = String(sessao.status || '').toUpperCase() === 'FINALIZADA' || Boolean(sessao.encerrada_em);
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
        .select('id, veiculo_id, motorista_id, tenant_id, iniciado_em, hodometro_inicial, distancia_gps_m, distancia_obd_m, distancia_final_m')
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
      status: ehFinalizada ? 'finalizado' : 'ativo',
      status_sessao: ehFinalizada ? 'finalizada' : 'em_andamento',
      distancia_gps_m: distGpsM,
      distancia_obd_m: distObdM,
      distancia_final_m: distFinalM,
      distancia_total_km: distTotalKm,
      distancia_km: distTotalKm
    };

    if (ehFinalizada && fimIso) {
      upsertPayload.finalizado_em = fimIso;
      upsertPayload.encerrado_em = fimIso;
    }

    if (odoFim !== null) {
      upsertPayload.km_final = odoFim;
      upsertPayload.hodometro_final = odoFim;
    }

    const { error: sessErr } = await supabase
      .from('sessoes_viatura')
      .upsert([upsertPayload], { onConflict: 'id' });

    if (sessErr) {
      const errDetail = sessErr?.message || JSON.stringify(sessErr);
      console.warn(`[TelemetriaQueue] Falha no upsert da sessão ${sessaoIdStr} no Supabase: ${errDetail}`);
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

      // 0. Drena eventos de ciclo de vida de sessão (INICIO_SESSAO / FIM_SESSAO) do IndexedDB ANTES de historico_posicoes
      let sincronizouSessaoIdb = false;
      if (isSupabaseConfigured && supabase) {
        try {
          const eventosSessao = await this.obterEventosSessaoIndexedDb();
          for (const ev of eventosSessao) {
            const okEv = await this.upsertSessaoOfflineNoSupabase(
              ev.sessao,
              somaDistPorSessao.get(String(ev.sessao.id)) || 0
            );
            if (okEv) {
              await this.deletarEventoSessaoIndexedDb(ev.evento_id);
              if (sqliteStorage.isAvailable()) {
                await sqliteStorage.marcarSessaoSincronizada(ev.sessao.id).catch(() => {});
              }
              sincronizouSessaoIdb = true;
              console.info(`[TelemetriaQueue] Evento ${ev.tipo} da sessão ${ev.sessao.id} sincronizado do IndexedDB.`);
            }
          }
        } catch (evErr: any) {
          console.warn('[TelemetriaQueue] Aviso ao drenar eventos de sessão do IndexedDB:', evErr?.message || evErr);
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
      if (!pendentes || pendentes.length === 0) return sincronizouPontosTrajeto || sincronizouSessaoIdb;

      const ids = pendentes.map(p => p.id);

      // Marca como em processo de envio no SQLite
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
          if (sqliteStorage.isAvailable()) {
            restantes = await sqliteStorage.contarPontosPendentes();
          }
        } catch {}
        console.info(`[Frotas360_Sync] Lote sincronizado | enviados=${pendentes.length} | restantes=${restantes}`);
        return true;
      } else {
        if (sqliteStorage.isAvailable()) {
          await sqliteStorage.marcarComoErro(ids, 'Falha no endpoint Supabase');
        }
        let pendentesTotal = pendentes.length;
        try {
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
   * Limpa fila total
   */
  public async limparTodaFila(): Promise<void> {
    if (sqliteStorage.isAvailable()) {
      await sqliteStorage.limparTodaFila();
    }
    if (this.dbPromise) {
      try {
        const db = await this.dbPromise;
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => resolve();
        });
      } catch (e) {}
    }
  }

  /**
   * Retorna a quantidade de itens na fila
   */
  public async contarPontosPendentes(): Promise<number> {
    if (sqliteStorage.isAvailable()) {
      try {
        return await sqliteStorage.contarPontosPendentes();
      } catch (err) {
        // Fallback para IndexedDB
      }
    }

    try {
      if (!this.dbPromise) this.dbPromise = this.initIndexedDB();
      const db = await this.dbPromise;
      return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const countRequest = tx.objectStore(STORE_NAME).count();
        countRequest.onsuccess = () => resolve(countRequest.result || 0);
        countRequest.onerror = () => resolve(0);
      });
    } catch (err) {
      return 0;
    }
  }
}

export const telemetriaQueue = TelemetriaQueueService.getInstance();
