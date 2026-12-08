import { supabase, isSupabaseConfigured } from './supabaseClient';
import { sqliteStorage } from './sqliteStorageService';

export type DatabaseProvider = 'supabase' | 'd1' | 'dual';

const PROVIDER_STORAGE_KEY = 'FROTAS360_DB_PROVIDER';
const LEGACY_ENGINE_KEY = 'frotas360_data_engine';

/**
 * Roteador de Banco de Dados Frotas-360 (Supabase Nativo Exclusivo)
 * Padrão: 'supabase'
 */
export class FleetDatabaseRouter {
  private static instance: FleetDatabaseRouter;

  private constructor() {}

  public static getInstance(): FleetDatabaseRouter {
    if (!FleetDatabaseRouter.instance) {
      FleetDatabaseRouter.instance = new FleetDatabaseRouter();
    }
    return FleetDatabaseRouter.instance;
  }

  /**
   * Obtém o provedor ativo: estritamente 'supabase'
   */
  public getActiveProvider(): DatabaseProvider {
    return 'supabase';
  }

  /**
   * Alias compatível para getActiveEngine()
   */
  public getActiveEngine(): DatabaseProvider {
    return this.getActiveProvider();
  }

  /**
   * Permite alterar dinamicamente o provedor ativo (mantido compatível)
   */
  public setActiveProvider(_provider: DatabaseProvider): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(PROVIDER_STORAGE_KEY, 'supabase');
        localStorage.setItem(LEGACY_ENGINE_KEY, 'supabase');
      }
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new Event('frotas360-db-provider-changed'));
      }
    } catch (err) {
      console.warn('[FleetRouter] Aviso ao gravar preferência de provedor:', err);
    }
  }

  /**
   * Inicializa com segurança as camadas SQLite (offline) e Supabase (online)
   * durante o boot do app sem jamais lançar exceção não tratada.
   */
  public async inicializarCamadasBanco(): Promise<{ sqlitePronto: boolean; supabasePronto: boolean }> {
    let sqlitePronto = false;
    try {
      sqlitePronto = await sqliteStorage.init();
    } catch (err) {
      console.warn('[FleetRouter] SQLite não inicializado no boot (fallback seguro ativo):', err);
      sqlitePronto = false;
    }

    const supabasePronto = this.isSupabaseReady();
    return { sqlitePronto, supabasePronto };
  }

  /**
   * Alias de conveniência
   */
  public setProvider(provider: DatabaseProvider): void {
    this.setActiveProvider(provider);
  }

  /**
   * Executa operação de escrita diretamente no Supabase com fallback seguro para cache local
   */
  public async executeWrite<T>(
    fallbackLocalOperation: () => Promise<T>,
    supabaseOperation?: () => Promise<any>
  ): Promise<T> {
    if (isSupabaseConfigured && supabaseOperation) {
      try {
        const res = await supabaseOperation();
        return res as T;
      } catch (err) {
        console.warn('[FleetRouter] Erro na escrita no Supabase:', err);
        return await fallbackLocalOperation();
      }
    }
    return await fallbackLocalOperation();
  }

  /**
   * Executa operação de transmissão síncrona / limpeza diretamente no Supabase e no cache local
   */
  public async executeBroadcast<T = any>(
    fallbackLocalOperation: () => Promise<T>,
    supabaseOperation?: () => Promise<any>
  ): Promise<{ d1: T; supabase?: any; d1Success: boolean; supabaseSuccess: boolean; error?: string }> {
    let localResult: T | undefined;
    let localSuccess = false;
    let sbResult: any | undefined;
    let supabaseSuccess = false;
    let capturedError: string | undefined;

    // Executa no Supabase
    if (isSupabaseConfigured && supabaseOperation) {
      try {
        sbResult = await supabaseOperation();
        supabaseSuccess = true;
      } catch (err: any) {
        console.error('[FleetRouter Broadcast] Erro na execução no Supabase:', err);
        capturedError = `Supabase: ${err?.message || err}`;
      }
    } else {
      supabaseSuccess = true;
    }

    // Executa no cache local
    try {
      localResult = await fallbackLocalOperation();
      localSuccess = true;
    } catch (err: any) {
      console.warn('[FleetRouter Broadcast] Erro na execução local:', err);
      if (!capturedError) capturedError = `Local: ${err?.message || err}`;
    }

    if (!supabaseSuccess && !localSuccess) {
      throw new Error(capturedError || 'Falha na execução no Supabase e cache local.');
    }

    return {
      d1: localResult as T,
      supabase: sbResult,
      d1Success: localSuccess,
      supabaseSuccess,
      error: capturedError
    };
  }

  /**
   * Executa operação de leitura diretamente no Supabase com fallback para o cache local
   */
  public async executeRead<T>(
    fallbackLocalOperation: () => Promise<T>,
    supabaseOperation?: () => Promise<T>
  ): Promise<T> {
    if (isSupabaseConfigured && supabaseOperation) {
      try {
        return await supabaseOperation();
      } catch (err) {
        console.warn('[FleetRouter] Falha na leitura no Supabase:', err);
        return await fallbackLocalOperation();
      }
    }

    return await fallbackLocalOperation();
  }

  /**
   * Verifica se o Supabase está pronto para operação
   */
  public isSupabaseReady(): boolean {
    return isSupabaseConfigured && !!supabase;
  }

  /**
   * Verifica se o SQLite nativo está pronto para persistência offline
   */
  public isSqliteReady(): boolean {
    try {
      return sqliteStorage.isAvailable();
    } catch {
      return false;
    }
  }
}

export const fleetDatabaseRouter = FleetDatabaseRouter.getInstance();
export const dbRouter = fleetDatabaseRouter;
