import { createClient, SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl && 
  supabaseAnonKey && 
  !supabaseAnonKey.includes('sua-chave')
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;

/**
 * Helper de paginação automática para historico_posicoes no Supabase:
 * Consulta em blocos (ex: 1.000 em 1.000) com .range(offset, offset + pageSize - 1)
 * até acumular 100% dos registros existentes sem truncar em 1.000 pontos.
 */
export async function buscarTodosPontosPaginadosSupabase(
  construirQuery: (cliente: SupabaseClient) => any,
  pageSize = 1000
): Promise<any[]> {
  if (!isSupabaseConfigured || !supabase) return [];

  const todosPontos: any[] = [];
  let offset = 0;
  let continuar = true;

  while (continuar) {
    try {
      const queryBase = construirQuery(supabase);
      const { data, error } = await queryBase.range(offset, offset + pageSize - 1);

      if (error) {
        console.warn(`[SupabasePaginacao] Erro no offset ${offset}:`, error);
        break;
      }

      if (!data || data.length === 0) {
        break;
      }

      todosPontos.push(...data);

      if (data.length < pageSize) {
        continuar = false;
      } else {
        offset += pageSize;
      }
    } catch (err) {
      console.error('[SupabasePaginacao] Exceção durante busca paginada:', err);
      break;
    }
  }

  return todosPontos;
}

