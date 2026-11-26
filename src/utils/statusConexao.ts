import { Veiculo } from '../types';

export interface StatusConexaoReal {
  status: 'online' | 'sem_sinal' | 'desligado' | 'sem_alimentacao';
  label: string;
  corTexto: string;
  corBg: string;
  corBorda: string;
  corPonto: string;
  ultimaColetaTexto: string;
  minutosAtras: number;
  fonte: 'celular' | 'obd_bluetooth' | 'obd2';
  badgeFonte: string;
  tipoRastreamento: 'celular' | 'obd_bluetooth' | 'obd2' | 'hibrido';
  armazenandoLocalmente?: boolean;
}

/**
 * Converte strings de data/hora ISO ou SQLite UTC para o formato brasileiro DD/MM/AAAA HH:mm:ss no fuso local.
 */
export function formatarDataHoraBR(dataStr?: string | null): string {
  if (!dataStr) return 'Agora';
  try {
    let s = String(dataStr).trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) s = s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z');
    const d = new Date(s);
    if (isNaN(d.getTime())) return dataStr;
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return dataStr;
  }
}

/**
 * Calcula o status real de conexão e badge de fonte conforme regras operacionais CCO:
 * - Online (Verde): Sinal recebido há menos de 3 minutos.
 * - Sem Sinal / Offline (Amarelo): Última posição recebida há mais de 3 minutos.
 * - Sem Alimentação (Cinza): Se telemetria OBD2 indicar corte de corrente ou ignição desligada.
 */
export function calcularStatusConexao(veiculo?: Veiculo): StatusConexaoReal {
  if (!veiculo) {
    return {
      status: 'sem_sinal',
      label: 'Sem Sinal',
      corTexto: 'text-slate-400',
      corBg: 'bg-slate-800/80',
      corBorda: 'border-slate-700',
      corPonto: 'bg-slate-500',
      ultimaColetaTexto: 'Desconhecido',
      minutosAtras: 999,
      fonte: 'obd2',
      badgeFonte: '🔌 OBD2 4G Nativo',
      tipoRastreamento: 'obd2'
    };
  }

  // 1. Identificar fonte de dados e badges solicitados
  const tipoRastreamento = (veiculo.tipo_fonte_rastreamento || veiculo.dispositivo?.tipo_fonte || 'obd2') as 'celular' | 'obd_bluetooth' | 'obd2' | 'hibrido';
  
  let fonte: 'celular' | 'obd_bluetooth' | 'obd2' = 'obd2';
  let badgeFonte = '🔌 OBD2 4G Nativo';

  const fDado = veiculo.fonte_dado as string | undefined;

  if (fDado === 'obd_bluetooth' || tipoRastreamento === 'obd_bluetooth') {
    fonte = 'obd_bluetooth';
    badgeFonte = '🔵 OBD2 Bluetooth + Celular';
  } else if (fDado === 'celular' || tipoRastreamento === 'celular') {
    fonte = 'celular';
    badgeFonte = '📱 Celular GPS';
  } else if (tipoRastreamento === 'hibrido') {
    const isCelular = fDado === 'celular';
    fonte = isCelular ? 'celular' : 'obd2';
    badgeFonte = isCelular ? '📱 Celular GPS' : '🔌 OBD2 4G Nativo';
  } else {
    fonte = 'obd2';
    badgeFonte = '🔌 OBD2 4G Nativo';
  }

  // 2. Calcular tempo decorrido desde a última leitura (prioriza ultima_atualizacao do Supabase)
  let minutosAtras = 999;
  let ultimaColetaTexto = 'Desconhecido';

  const rawTimestamp = veiculo.ultima_atualizacao || veiculo.sincronizado_em || veiculo.capturado_em;
  if (rawTimestamp) {
    let dateObj: Date | null = null;
    if (typeof rawTimestamp === 'string') {
      if (rawTimestamp.includes('-') && rawTimestamp.includes(':')) {
        // Formato SQLite datetime('now') 'YYYY-MM-DD HH:MM:SS' em UTC ou ISO
        const iso = rawTimestamp.includes('T') ? rawTimestamp : rawTimestamp.replace(' ', 'T') + (rawTimestamp.endsWith('Z') ? '' : 'Z');
        dateObj = new Date(iso);
      } else if (rawTimestamp.includes(':') && !rawTimestamp.includes('-')) {
        const hoje = new Date();
        const [h, m, s] = (rawTimestamp || '').split(':').map(Number);
        dateObj = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), h || 0, m || 0, s || 0);
      }
    }
    if (dateObj && !isNaN(dateObj.getTime())) {
      const diffMs = Math.max(0, Date.now() - dateObj.getTime());
      minutosAtras = Math.floor(diffMs / 60000);
      if (minutosAtras === 0) {
        ultimaColetaTexto = 'Agora';
      } else if (minutosAtras < 60) {
        ultimaColetaTexto = `Última coleta: há ${minutosAtras} min`;
      } else {
        const horas = Math.floor(minutosAtras / 60);
        ultimaColetaTexto = `Última coleta: há ${horas}h ${minutosAtras % 60}m`;
      }
    } else {
      ultimaColetaTexto = `Última coleta: ${formatarDataHoraBR(rawTimestamp)}`;
    }
  }

  const rpmAtual = Number(veiculo.ultimo_rpm) || 0;
  const ignicaoLigada = veiculo.ultima_ignicao === 1 || veiculo.ultima_ignicao === true || String(veiculo.ultima_ignicao) === '1' || rpmAtual > 0;

  // 3. Status Operacional Disponível (Viatura liberada / sem condutor ativo)
  if (veiculo.status_operacional === 'disponivel') {
    return {
      status: 'online',
      label: 'DISPONÍVEL (LIVRE)',
      corTexto: 'text-sky-400',
      corBg: 'bg-sky-500/15',
      corBorda: 'border-sky-500/40',
      corPonto: 'bg-sky-400',
      ultimaColetaTexto,
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento
    };
  }

  // Se a viatura estiver com motor desligado ou telemetria expirada (> 5 min)
  if (!ignicaoLigada && veiculo.status_operacional === 'desligado') {
    return {
      status: 'desligado',
      label: 'Desligado / Em Espera',
      corTexto: 'text-slate-400',
      corBg: 'bg-slate-800/80',
      corBorda: 'border-slate-700',
      corPonto: 'bg-slate-500',
      ultimaColetaTexto,
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento,
      armazenandoLocalmente: false
    };
  }

  // 4. Parado Ligado em tempo real (requer ignição/RPM ativo e comunicação recente <= 5 min)
  if (veiculo.status_operacional === 'parado_ligado' && minutosAtras <= 5 && ignicaoLigada) {
    return {
      status: 'online',
      label: 'PARADO LIGADO',
      corTexto: 'text-amber-400',
      corBg: 'bg-amber-500/15',
      corBorda: 'border-amber-500/40',
      corPonto: 'bg-amber-400',
      ultimaColetaTexto: 'Sinal em tempo real',
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento
    };
  }

  // 5. Em Trânsito em tempo real (requer comunicação recente <= 5 min e ignição ativa)
  if (minutosAtras <= 5 && ignicaoLigada) {
    return {
      status: 'online',
      label: 'EM TRÂNSITO (ONLINE)',
      corTexto: 'text-emerald-400',
      corBg: 'bg-emerald-500/15',
      corBorda: 'border-emerald-500/40',
      corPonto: 'bg-emerald-400',
      ultimaColetaTexto: 'Sinal em tempo real',
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento
    };
  }

  // 6. Regra de Ausência de Sinal / Perda de Conexão com Motor Ligado ou em Sessão Ativa
  const emDeslocamentoOuLigado = ignicaoLigada || rpmAtual > 0 || Number(veiculo.ultima_velocidade) >= 2.0;
  const temSessaoOuCondutor = Boolean(veiculo.motorista_ativo_id || veiculo.motorista_id || (veiculo as any).em_viagem);

  if (minutosAtras > 5 || veiculo.status_operacional === 'sem_comunicacao') {
    // Se o veículo possui motor comprovadamente ligado ou estava em deslocamento recente:
    if (emDeslocamentoOuLigado && minutosAtras <= 15) {
      return {
        status: 'sem_sinal',
        label: 'Sem Conexão / Armazenando Localmente',
        corTexto: 'text-amber-400',
        corBg: 'bg-amber-500/15',
        corBorda: 'border-amber-500/40',
        corPonto: 'bg-amber-400 animate-pulse',
        ultimaColetaTexto: `${ultimaColetaTexto} (Buffer Local Ativo)`,
        minutosAtras,
        fonte,
        badgeFonte,
        tipoRastreamento,
        armazenandoLocalmente: true
      };
    }

    // Caso contrário, veículo sem telemetria recente/motor desligado
    return {
      status: 'desligado',
      label: 'Desligado / Em Espera',
      corTexto: 'text-slate-400',
      corBg: 'bg-slate-800/80',
      corBorda: 'border-slate-700',
      corPonto: 'bg-slate-500',
      ultimaColetaTexto,
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento,
      armazenandoLocalmente: false
    };
  }

  // 7. Regra de Sem Alimentação / Desligado
  const tensao = Number(veiculo.ultima_tensao_bateria);
  const corteCorrente = tensao > 0 && tensao < 11.2;
  const ignicaoDesligada = !ignicaoLigada && rpmAtual === 0;

  if (corteCorrente || ignicaoDesligada || veiculo.status_operacional === 'desligado') {
    return {
      status: corteCorrente ? 'sem_alimentacao' : 'desligado',
      label: corteCorrente ? 'Corte de Alimentação' : 'Desligado / Em Espera',
      corTexto: 'text-slate-400',
      corBg: 'bg-slate-800/80',
      corBorda: 'border-slate-700',
      corPonto: 'bg-slate-500',
      ultimaColetaTexto,
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento,
      armazenandoLocalmente: false
    };
  }

  // 8. Online Geral (se ignição ativa)
  if (ignicaoLigada) {
    return {
      status: 'online',
      label: 'Online',
      corTexto: 'text-emerald-400',
      corBg: 'bg-emerald-500/10',
      corBorda: 'border-emerald-500/30',
      corPonto: 'bg-emerald-400',
      ultimaColetaTexto: 'Sinal em tempo real',
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento
    };
  }

  return {
    status: 'desligado',
    label: 'Aguardando Ignição',
    corTexto: 'text-slate-400',
    corBg: 'bg-slate-800/80',
    corBorda: 'border-slate-700',
    corPonto: 'bg-slate-500',
    ultimaColetaTexto,
    minutosAtras,
    fonte,
    badgeFonte,
    tipoRastreamento,
    armazenandoLocalmente: false
  };
}
