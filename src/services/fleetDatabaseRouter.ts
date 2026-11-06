import { supabase, isSupabaseConfigured } from './supabaseClient';

export type DatabaseProvider = 'd1' | 'dual' | 'supabase';

const PROVIDER_STORAGE_KEY = 'FROTAS360_DB_PROVIDER';

/**
 * Roteador de Banco de Dados Dual-Engine (Cloudflare D1 + Supabase PostgreSQL)
 * Gerencia a seleção inteligente do provedor de dados:
 * - 'd1': opera exclusivamente com Cloudflare D1.
 * - 'dual': leitura prioritária no D1/Supabase com escrita no D1 e réplica assíncrona para o Supabase.
 * - 'supabase': leitura e escrita prioritária no Supabase com fallback resiliente para o D1.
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
   * Obtém o provedor ativo configurado no ambiente ou persistido no navegador
   */
  public getActiveProvider(): DatabaseProvider {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(PROVIDER_STORAGE_KEY) as DatabaseProvider | null;
      if (stored && ['d1', 'dual', 'supabase'].includes(stored)) {
        return stored;
      }
    }

    const envProvider = import.meta.env.VITE_ACTIVE_DB_PROVIDER as DatabaseProvider | undefined;
    if (envProvider && ['d1', 'dual', 'supabase'].includes(envProvider)) {
      return envProvider;
    }

    return 'dual';
  }

  /**
   * Permite alterar dinamicamente o provedor ativo
   */
  public setActiveProvider(provider: DatabaseProvider): void {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PROVIDER_STORAGE_KEY, provider);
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
    const provider = this.getActiveProvider();

    if (provider === 'supabase' && isSupabaseConfigured && supabaseOperation) {
      try {
        const res = await supabaseOperation();
        return res as T;
      } catch (err) {
        console.warn('[FleetRouter] Falha na escrita no Supabase. Acionando fallback para Cloudflare D1:', err);
        return await d1Operation();
      }
    }

    if (provider === 'dual') {
      const d1Result = await d1Operation();
      if (isSupabaseConfigured && supabaseOperation) {
        // Espelhamento assíncrono em background sem bloquear o retorno à interface do usuário
        Promise.resolve()
          .then(() => supabaseOperation())
          .catch((err) => {
            console.warn('[FleetRouter Dual-Write] Falha silenciosa no espelhamento para Supabase:', err);
          });
      }
      return d1Result;
    }

    // Provedor 'd1' padrão
    return await d1Operation();
  }

  /**
   * Executa operação de leitura com comutação transparente e fallback resiliente
   */
  public async executeRead<T>(
    d1Operation: () => Promise<T>,
    supabaseOperation?: () => Promise<T>
  ): Promise<T> {
    const provider = this.getActiveProvider();

    if (provider === 'supabase' && isSupabaseConfigured && supabaseOperation) {
      try {
        return await supabaseOperation();
      } catch (err) {
        console.warn('[FleetRouter] Falha na leitura no Supabase. Recorrendo com fallback para Cloudflare D1:', err);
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
