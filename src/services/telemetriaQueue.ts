import { PontoOfflineFila } from '../types';
import { gravarLoteTelemetriaSupabase, PontoTelemetriaItem } from './telemetriaService';

const DB_NAME = 'frotas360_telemetria_db';
const DB_VERSION = 1;
const STORE_NAME = 'fila_posicoes';

export class TelemetriaQueueService {
  private static instance: TelemetriaQueueService;
  private dbPromise: Promise<IDBDatabase>;
  private sincronizando: boolean = false;
  private syncInterval: any = null;

  private constructor() {
    this.dbPromise = this.initDB();
    this.iniciarSincronizadorBackground();
  }

  public static getInstance(): TelemetriaQueueService {
    if (!TelemetriaQueueService.instance) {
      TelemetriaQueueService.instance = new TelemetriaQueueService();
    }
    return TelemetriaQueueService.instance;
  }

  private initDB(): Promise<IDBDatabase> {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      return Promise.reject(new Error('IndexedDB não suportado neste ambiente.'));
    }

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          // Cria store com chave primária 'id'
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  }

  /**
   * Adiciona um ou mais pontos à fila local do IndexedDB com sync_status: 'pendente'
   */
  public async enfileirarPonto(ponto: PontoOfflineFila): Promise<void> {
    try {
      const pontoComStatus: PontoOfflineFila = {
        ...ponto,
        sync_status: ponto.sync_status || 'pendente'
      };

      const db = await this.dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(pontoComStatus);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('[TelemetriaQueue] Falha ao enfileirar ponto no IndexedDB:', err);
    }
  }

  /**
   * Obtém os pontos pendentes da fila (ordenados por captura)
   */
  public async obterPontosPendentes(limite: number = 50): Promise<PontoOfflineFila[]> {
    try {
      const db = await this.dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const request = store.getAll(undefined, limite);
        request.onsuccess = () => {
          const resultado: PontoOfflineFila[] = request.result || [];
          // Ordenação estritamente cronológica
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
    const db = await this.dbPromise;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      ids.forEach(id => store.delete(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /**
   * Sincronizador em lote com o Supabase com preservação de ordem cronológica
   */
  public async descarregarParaSupabase(): Promise<boolean> {
    if (this.sincronizando) return false;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

    try {
      this.sincronizando = true;
      const pendentes = await this.obterPontosPendentes(50);
      if (!pendentes || pendentes.length === 0) return false;

      const pontosBatch: PontoTelemetriaItem[] = pendentes.map(p => ({
        sessaoId: p.sessao_id,
        veiculoId: p.veiculo_id,
        tenantId: p.tenant_id,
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
      }));

      const sucesso = await gravarLoteTelemetriaSupabase(pontosBatch);
      if (sucesso) {
        const ids = pendentes.map(p => p.id);
        await this.deletarPontosSincronizados(ids);
        console.log(`[TelemetriaQueue] ${pendentes.length} pontos sincronizados com o Supabase com sucesso.`);
        return true;
      }
      return false;
    } catch (e) {
      console.warn('[TelemetriaQueue] Falha temporária na sincronização:', e);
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
    }, 12000);
  }

  /**
   * Método para zerar a base ao liberar o veículo
   */
  public async limparTodaFila(): Promise<void> {
    const db = await this.dbPromise;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
    });
  }

  /**
   * Retorna a quantidade de itens na fila
   */
  public async contarPontosPendentes(): Promise<number> {
    try {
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
