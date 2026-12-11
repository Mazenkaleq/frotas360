import { supabase, isSupabaseConfigured } from './supabaseClient';
import { sqliteStorage } from './sqliteStorageService';

// Encerramento rápido com corte sustentado de ignição (6–8 segundos: 5 ciclos de ~1.5s com RPM=0 e Vel=0)
// Parada temporária com motor ligado (RPM > 0, semáforo, marcha lenta) NUNCA encerra a sessão.
const REQUIRED_IDLE_CYCLES = 5; // ~7,5 segundos (6–8s sustentados) com RPM=0 e Vel=0
let idleCounter = 0;

export interface WatchdogIgnicaoResultado {
  motorDesligado: boolean;
  sessaoEncerrada: boolean;
  encerradoEm?: string;
  erro?: string;
}

/**
 * Processador autônomo do Watchdog de Ignição.
 * Monitora rotação do motor (RPM), deslocamento (Velocidade) e opcionalmente tensão/ignição.
 * Quando RPM=0 e velocidade < 1.0 km/h permanecem sustentados por 6–8 segundos (REQUIRED_IDLE_CYCLES = 5 em loops de 1.5s),
 * dispara o encerramento atômico imediato no Supabase e na base local SQLite.
 */
export async function processarWatchdogIgnicao(
  rpm: number,
  velocidade: number,
  sessaoAtivaId: string | number | null | undefined,
  supabaseClient: any = supabase,
  veiculoId?: string | number | null
): Promise<WatchdogIgnicaoResultado> {
  const rpmNum = Number(rpm || 0);
  const velNum = Number(velocidade || 0);
  // O motor só é considerado desligado se RPM for estritamente 0 e velocidade for inferior a 1.0 km/h.
  // Se RPM > 0 (mesmo com velocidade 0 em semáforo ou marcha lenta), a sessão NUNCA encerra.
  const motorDesligado = rpmNum === 0 && velNum < 1.0;

  if (motorDesligado && sessaoAtivaId) {
    idleCounter++;
    if (idleCounter >= REQUIRED_IDLE_CYCLES) {
      console.log(`[WATCHDOG] Motor desligado confirmado (${idleCounter} ciclos com RPM=0 e Vel=0). Encerrando sessão de forma rápida...`);
      const timestampFim = new Date().toISOString();
      const sessaoIdStr = String(sessaoAtivaId);

      try {
        // 1. Persistência Offline-First Imediata no SQLite Nativo Local
        // Grava ANTES de qualquer chamada de rede para blindar contra perda de sinal Bluetooth/4G
        if (sqliteStorage.isAvailable()) {
          try {
            await sqliteStorage.encerrarSessaoLocal(sessaoIdStr, timestampFim);
            console.log('[SQLite] Encerramento de sessão persistido com sucesso no banco local.');
          } catch (sqlErr: any) {
            const errDet = sqlErr?.message || JSON.stringify(sqlErr);
            console.warn(`[WATCHDOG] Falha ao gravar encerramento local no SQLite: ${errDet}`);
          }
        }

        // 2. Atualiza o Supabase atomicamente
        const client = supabaseClient || (isSupabaseConfigured ? supabase : null);
        let errorSb = null;

        if (client) {
          const updatePayload: Record<string, any> = {
            encerrado_em: timestampFim,
            finalizado_em: timestampFim,
            status: 'finalizado',
            status_sessao: 'finalizada'
          };

          const { error } = await client
            .from('sessoes_viatura')
            .update(updatePayload)
            .eq('id', sessaoIdStr);

          errorSb = error;

          // Se veiculoId fornecido, atualiza o status_operacional para 'desligado' e reseta ignição
          if (veiculoId) {
            await client
              .from('veiculos')
              .update({
                status_operacional: 'desligado',
                em_viagem: false,
                motorista_id: null,
                motorista_ativo_id: null,
                ultima_velocidade: 0,
                ultimo_rpm: 0,
                ultima_ignicao: 0,
                atualizado_em: timestampFim,
                ultima_atualizacao: timestampFim
              })
              .eq('id', String(veiculoId));
          }
        }

        // 3. Marca como sincronizado no SQLite caso o envio ao Supabase tenha ocorrido com sucesso
        if (!errorSb && sqliteStorage.isAvailable()) {
          try {
            await sqliteStorage.marcarSessaoSincronizada(sessaoIdStr);
          } catch (syncErr) {
            console.warn('[WATCHDOG] Falha ao marcar sincronizado no SQLite:', syncErr);
          }
        }

        if (!errorSb) {
          console.log('[WATCHDOG] Sessão encerrada com sucesso no Supabase e SQLite!');
          idleCounter = 0;
          return {
            motorDesligado: true,
            sessaoEncerrada: true,
            encerradoEm: timestampFim
          };
        } else {
          const errDetail = errorSb?.message || JSON.stringify(errorSb);
          console.error(`[WATCHDOG] Falha ao encerrar sessão no Supabase: ${errDetail}`);
          return {
            motorDesligado: true,
            sessaoEncerrada: false,
            erro: errorSb.message || 'Falha Supabase'
          };
        }
      } catch (err: any) {
        const errDetail = err?.message || JSON.stringify(err);
        console.error(`[WATCHDOG] Exceção durante encerramento atômico: ${errDetail}`);
        return {
          motorDesligado: true,
          sessaoEncerrada: false,
          erro: err?.message || 'Erro inesperado'
        };
      }
    }

    return {
      motorDesligado: true,
      sessaoEncerrada: false
    };
  } else {
    idleCounter = 0;
    return {
      motorDesligado: false,
      sessaoEncerrada: false
    };
  }
}

/**
 * Reseta o contador interno de ciclos de ociosidade
 */
export function resetarWatchdogIgnicao(): void {
  idleCounter = 0;
}

