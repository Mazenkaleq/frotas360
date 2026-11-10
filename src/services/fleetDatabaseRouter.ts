import { supabase, isSupabaseConfigured } from './supabaseClient';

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
   * Obtém o provedor ativo configurado no ambiente ou persistido no navegador.
   * Na release build-216, o padrão absoluto é 'supabase'.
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
   * Permite alterar dinamicamente o provedor ativo
   */
  public setActiveProvider(provider: DatabaseProvider): void {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PROVIDER_STORAGE_KEY, provider);
      localStorage.setItem(LEGACY_ENGINE_KEY, provider);
      window.dispatchEvent(new Event('frotas360-db-provider-changed'));
    }
  }

  /**
   * Alias de conveniência
   */
  public setProvider(provider: DatabaseProvider): void {
    this.setActiveProvider(provider);
  }

  /**
   * Executa operação de escrita comutando ou espelhando conforme o modo ativo:
   * - Em 'dual': executa a operação primária no D1 retornando imediatamente à UI e espelha em segundo plano no Supabase.
   * - Em 'supabase': executa no Supabase (se configurado) e em caso de falha recorre ao D1.
   * - Em 'd1': executa exclusivamente no D1.
   */
  public async executeWrite<T>(
    d1Operation: () => Promise<T>,
    supabaseOperation?: () => Promise<any>
  ): Promise<T> {
    if (isSupabaseConfigured && supabaseOperation) {
      try {
        const res = await supabaseOperation();
        return res as T;
      } catch (err) {
        console.warn('[FleetRouter] Erro na escrita no Supabase:', err);
        return await d1Operation();
      }
    }
    return await d1Operation();
  }

  /**
   * Executa operação de limpeza ou transmissão síncrona em ambos os motores (Dual-Engine Broadcast/Wipe),
   * aguardando e reportando o status tanto do Cloudflare D1 quanto do Supabase PostgreSQL.
   */
  public async executeBroadcast<T = any>(
    d1Operation: () => Promise<T>,
    supabaseOperation?: () => Promise<any>
  ): Promise<{ d1: T; supabase?: any; d1Success: boolean; supabaseSuccess: boolean; error?: string }> {
    let d1Result: T | undefined;
    let d1Success = false;
    let sbResult: any | undefined;
    let supabaseSuccess = false;
    let capturedError: string | undefined;

    // Executa no D1
    try {
      d1Result = await d1Operation();
      d1Success = true;
    } catch (err: any) {
      console.error('[FleetRouter Broadcast] Erro na execução no D1:', err);
      capturedError = `D1: ${err?.message || err}`;
    }

    // Executa no Supabase se configurado
    if (isSupabaseConfigured && supabaseOperation) {
      try {
        sbResult = await supabaseOperation();
        supabaseSuccess = true;
      } catch (err: any) {
        console.error('[FleetRouter Broadcast] Erro na execução no Supabase:', err);
        const sbErr = `Supabase: ${err?.message || err}`;
        capturedError = capturedError ? `${capturedError} | ${sbErr}` : sbErr;
      }
    } else {
      supabaseSuccess = true; // Supabase não habilitado/necessário
    }

    if (!d1Success && !supabaseSuccess) {
      throw new Error(capturedError || 'Falha na execução em ambos os bancos (D1 e Supabase).');
    }

    return {
      d1: d1Result as T,
      supabase: sbResult,
      d1Success,
      supabaseSuccess,
      error: capturedError
    };
  }

  /**
   * Executa operação de leitura com comutação transparente e fallback resiliente
   */
  public async executeRead<T>(
    d1Operation: () => Promise<T>,
    supabaseOperation?: () => Promise<T>
  ): Promise<T> {
    if (isSupabaseConfigured && supabaseOperation) {
      try {
        return await supabaseOperation();
      } catch (err) {
        console.warn('[FleetRouter] Falha na leitura no Supabase:', err);
        return await d1Operation();
      }
    }

    return await d1Operation();
  }

  /**
   * Verifica se o Supabase está pronto para operação
   */
  public isSupabaseAvailable(): boolean {
    return isSupabaseConfigured && supabase !== null;
  }
}

export const fleetDatabaseRouter = FleetDatabaseRouter.getInstance();
export const dbRouter = fleetDatabaseRouter;
