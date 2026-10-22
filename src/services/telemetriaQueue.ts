import { PontoOfflineFila } from '../types';

const DB_NAME = 'frotas360_telemetria_db';
const DB_VERSION = 1;
const STORE_NAME = 'fila_posicoes';

export class TelemetriaQueueService {
  private static instance: TelemetriaQueueService;
  private dbPromise: Promise<IDBDatabase>;

  private constructor() {
    this.dbPromise = this.initDB();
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
          // Cria store com autoIncrement se id não for fornecido, ou chave primária 'id'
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
   * Adiciona um ou mais pontos à fila local do IndexedDB
   */
  public async enfileirarPonto(ponto: PontoOfflineFila): Promise<void> {
    try {
      const db = await this.dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(ponto);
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
        request.onsuccess = () => resolve(request.result || []);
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
