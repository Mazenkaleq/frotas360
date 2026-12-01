import { PontoOfflineFila } from '../types';
import { gravarLoteTelemetriaSupabase, deduplicarPontosLoteEstrito, PontoTelemetriaItem, getTenantAtivoConsistente } from './telemetriaService';
import { sqliteStorage } from './sqliteStorageService';
import { supabase, isSupabaseConfigured } from './supabaseClient';

const DB_NAME = 'frotas360_telemetria_db';
const DB_VERSION = 1;
const STORE_NAME = 'fila_posicoes';

export class TelemetriaQueueService {
  private static instance: TelemetriaQueueService;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private sincronizando: boolean = false;
  private syncInterval: any = null;
  private migracaoConcluida: boolean = false;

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
   * Adiciona um ou mais pontos à fila local (SQLite se disponível, ou IndexedDB como fallback)
   * Aplica pré-filtro estrito por (sessao_id + segundo UTC) para descartar leituras redundantes ou zeradas
   */
  private ultimoPontoEnfileirado: { timeMs: number; segundoUtc: number; lat: number; lng: number; vel: number; rpm: number; sessaoId?: string; odoKm?: number | null; distM?: number | null } | null = null;

  public async enfileirarPonto(ponto: PontoOfflineFila): Promise<void> {
    const timeMs = ponto.capturado_em ? new Date(ponto.capturado_em).getTime() : Date.now();
    const segundoUtc = Math.floor((Number.isFinite(timeMs) ? timeMs : Date.now()) / 1000);
    const lat = Number(ponto.latitude);
    const lng = Number(ponto.longitude);
    const vel = Number(ponto.velocidade || 0);
    const rpm = Number(ponto.rpm || 0);
    const sessaoStr = String(ponto.sessao_id || '');
    const odoKm = ponto.odometro_km !== undefined && ponto.odometro_km !== null ? Number(ponto.odometro_km) : null;
    const distM = ponto.distancia_percorrida_m !== undefined && ponto.distancia_percorrida_m !== null ? Number(ponto.distancia_percorrida_m) : null;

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
   * Sincronizador em lote com o Supabase com preservação de ordem cronológica
   */
  public async descarregarParaSupabase(): Promise<boolean> {
    if (this.sincronizando) return false;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

    try {
      this.sincronizando = true;

      // 1. Sincroniza sessoes finalizadas pendentes no SQLite nativo com o Supabase
      if (sqliteStorage.isAvailable()) {
        try {
          const sessoesPendentes = await sqliteStorage.obterSessoesFinalizadasPendentes();
          if (sessoesPendentes && sessoesPendentes.length > 0 && isSupabaseConfigured && supabase) {
            for (const s of sessoesPendentes) {
              const fimIso = s.encerrada_em || new Date().toISOString();
              const updateData: Record<string, any> = {
                status: 'finalizado',
                status_sessao: 'finalizada',
                finalizado_em: fimIso,
                encerrado_em: fimIso
              };
              if (s.odometro_final !== null && s.odometro_final !== undefined) {
                updateData.km_final = Number(s.odometro_final);
                updateData.hodometro_final = Number(s.odometro_final);
              }

              const { error: sessErr } = await supabase
                .from('sessoes_viatura')
                .update(updateData)
                .eq('id', String(s.id));

              if (!sessErr) {
                await sqliteStorage.marcarSessaoSincronizada(s.id);
                console.info(`[TelemetriaQueue] Sessão pendente ${s.id} sincronizada no Supabase.`);
              } else {
                const errDetail = sessErr?.message || JSON.stringify(sessErr);
                console.warn(`[TelemetriaQueue] Falha ao sincronizar sessão ${s.id} no Supabase: ${errDetail}`);
              }
            }
          }
        } catch (sErr: any) {
          const errDetail = sErr?.message || JSON.stringify(sErr);
          console.warn(`[TelemetriaQueue] Erro ao processar sessoes pendentes do SQLite: ${errDetail}`);
        }
      }

      // 2. Sincroniza pontos pendentes de pontos_trajeto (se houver registros gravados offline)
      if (sqliteStorage.isAvailable() && isSupabaseConfigured && supabase) {
        try {
          const pontosTrajeto = await sqliteStorage.obterPontosTrajetoPendentes(50);
          if (pontosTrajeto && pontosTrajeto.length > 0) {
            const tenantAtivoFila = getTenantAtivoConsistente();
            const trajetoBatch: PontoTelemetriaItem[] = pontosTrajeto.map(pt => ({
              sessaoId: pt.sessao_id,
              veiculoId: pt.sessao_id, // Identificador de contexto
              tenantId: tenantAtivoFila,
              latitude: Number(pt.latitude),
              longitude: Number(pt.longitude),
              velocidade: 0,
              rpm: 0,
              ignicao: 1,
              eventoTipo: 'TRAJETO_OFFLINE',
              capturadoEm: pt.criado_em
            }));

            const okTrajeto = await gravarLoteTelemetriaSupabase(trajetoBatch);
            if (okTrajeto) {
              const trajetoIds = pontosTrajeto.map(p => Number(p.id));
              await sqliteStorage.marcarPontosTrajetoSincronizados(trajetoIds);
              console.info(`[TelemetriaQueue] ${trajetoIds.length} pontos de pontos_trajeto sincronizados e purgados com sucesso.`);
            }
          }
        } catch (tErr: any) {
          const errDetail = tErr?.message || JSON.stringify(tErr);
          console.warn(`[TelemetriaQueue] Aviso ao sincronizar pontos_trajeto: ${errDetail}`);
        }
      }

      // 3. Sincroniza lote de posições pendentes da telemetria_queue
      const pendentes = await this.obterPontosPendentes(50);
      if (!pendentes || pendentes.length === 0) return false;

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
   * Inicia sincronizador em background contínuo
   */
  public iniciarSincronizadorBackground(): void {
    if (this.syncInterval) return;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log('[TelemetriaQueue] Conexão restabelecida. Descarregando fila offline para o Supabase...');
        this.descarregarParaSupabase().catch(() => {});
      });
    }

    this.syncInterval = setInterval(() => {
      this.descarregarParaSupabase().catch(() => {});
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
