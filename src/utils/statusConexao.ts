import { Veiculo } from '../types';

export interface StatusConexaoReal {
  status: 'online' | 'sem_sinal' | 'sem_alimentacao';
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

  // 2. Calcular tempo decorrido desde a última leitura
  let minutosAtras = 0;
  let ultimaColetaTexto = 'Recentemente';

  const timestampIso = veiculo.capturado_em || veiculo.sincronizado_em;
  if (timestampIso) {
    const diffMs = Date.now() - new Date(timestampIso).getTime();
    if (!isNaN(diffMs) && diffMs >= 0) {
      minutosAtras = Math.floor(diffMs / 60000);
      if (minutosAtras === 0) {
        ultimaColetaTexto = 'Agora';
      } else if (minutosAtras < 60) {
        ultimaColetaTexto = `Última coleta: há ${minutosAtras} min`;
      } else {
        const horas = Math.floor(minutosAtras / 60);
        ultimaColetaTexto = `Última coleta: há ${horas}h ${minutosAtras % 60}m`;
      }
    }
  } else if (veiculo.ultima_atualizacao) {
    ultimaColetaTexto = `Última coleta: ${veiculo.ultima_atualizacao}`;
    minutosAtras = 0;
  }

  // 3. Regra de Ausência de Sinal (> 3 min)
  if (minutosAtras > 3 || veiculo.status_operacional === 'sem_comunicacao') {
    return {
      status: 'sem_sinal',
      label: 'Sem Sinal / Offline',
      corTexto: 'text-amber-400',
      corBg: 'bg-amber-500/10',
      corBorda: 'border-amber-500/30',
      corPonto: 'bg-amber-400',
      ultimaColetaTexto,
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento
    };
  }

  // 4. Regra de Sem Alimentação (Cinza)
  const tensao = Number(veiculo.ultima_tensao_bateria);
  const corteCorrente = tensao > 0 && tensao < 11.2;
  const ignicaoDesligada = !veiculo.ultima_ignicao || veiculo.ultima_ignicao === 0 || veiculo.status_operacional === 'desligado';

  if (fonte === 'obd2' && (corteCorrente || ignicaoDesligada)) {
    return {
      status: 'sem_alimentacao',
      label: corteCorrente ? 'Corte de Alimentação' : 'Sem Alimentação / Desligado',
      corTexto: 'text-slate-400',
      corBg: 'bg-slate-800/80',
      corBorda: 'border-slate-700',
      corPonto: 'bg-slate-500',
      ultimaColetaTexto,
      minutosAtras,
      fonte,
      badgeFonte,
      tipoRastreamento
    };
  }

  // 5. Online (Verde)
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
