import React, { useMemo, useState } from 'react';
import { 
  Truck, 
  Key, 
  Compass, 
  Gauge, 
  Thermometer, 
  BatteryCharging, 
  UserCheck, 
  Fuel, 
  Droplet,
  AlertTriangle,
  X,
  Clock,
  Play,
  LogOut,
  Bluetooth,
  Smartphone,
  AlertCircle,
  Pencil
} from 'lucide-react';
import { Veiculo } from '../types';
import { useStore } from '../store/useStore';
import { calcularStatusConexao } from '../utils/statusConexao';
import { telemetriaService } from '../services/telemetriaService';

interface CardViaturaProps {
  veiculo: Veiculo;
  modoTelao?: boolean;
  onFechar?: () => void;
  onEditar?: (veiculo: Veiculo) => void;
  onAssumirTurno?: (veiculoId: string | number) => void;
  onFinalizarTurno?: (veiculoId: string | number) => void;
  isEmConducao?: boolean;
  usuarioNome?: string;
  className?: string;
  onInjetarPontoTeste?: (veiculoId: string | number) => void;
  gpsAviso?: string | null;
  onFecharGpsAviso?: () => void;
  queueLength?: number;
}

export const CardViatura: React.FC<CardViaturaProps> = ({
  veiculo,
  modoTelao = false,
  onFechar,
  onEditar,
  onAssumirTurno,
  onFinalizarTurno,
  isEmConducao = false,
  usuarioNome,
  className = '',
  onInjetarPontoTeste,
  gpsAviso,
  onFecharGpsAviso,
  queueLength = 0
}) => {
  if (!veiculo) return null;

  const statusInfo = calcularStatusConexao(veiculo);

  // Calcula métricas ECU via telemetriaService (MAF, RPM, Temperatura, Bateria)
  const telemetria = telemetriaService.calcularMetricas({
    velocidade_kmh: veiculo.ultima_velocidade,
    rpm: veiculo.ultimo_rpm,
    temperatura_motor: veiculo.ultima_temperatura_motor,
    nivel_combustivel_pct: veiculo.ultimo_nivel_combustivel,
    tensao_bateria_v: veiculo.ultima_tensao_bateria,
    tipo_combustivel: veiculo.tipo_combustivel,
    ignicao: veiculo.ultima_ignicao
  });

  // Identifica origem do dado de rastreamento
  const tipoFonte =
    (veiculo as any).tipo_fonte_rastreamento ||
    (veiculo as any).origem_rastreamento ||
    veiculo.fonte_dado ||
    veiculo.dispositivo?.tipo_fonte ||
    'celular';

  const isExclusivoCelular =
    (tipoFonte === 'celular' || (veiculo as any).origem_rastreamento === 'celular' || veiculo.tipo_fonte_rastreamento === 'celular') &&
    veiculo.tipo_fonte_rastreamento !== 'obd_bluetooth' &&
    veiculo.tipo_fonte_rastreamento !== 'obd_4g' &&
    (veiculo.tipo_fonte_rastreamento as string) !== 'obd2';

  const tooltipOBD = "Disponível com leitor OBD2 Bluetooth ou Rastreador 4G";

  // Cálculo de tempo decorrido da sessão/turno
  const tempoDecorrido = useMemo(() => {
    const inicio = veiculo.turno_iniciado_em || (veiculo as any).sessao_iniciada_em || (veiculo as any).iniciado_em;
    if (!inicio) return null;
    const diffMs = Date.now() - new Date(inicio).getTime();
    if (isNaN(diffMs) || diffMs < 0) return null;
    const totalMin = Math.floor(diffMs / 60000);
    const horas = Math.floor(totalMin / 60);
    const minutos = totalMin % 60;
    if (horas > 0) {
      return `${horas}h ${minutos.toString().padStart(2, '0')}m`;
    }
    return `${minutos} min`;
  }, [veiculo.turno_iniciado_em, (veiculo as any).sessao_iniciada_em, (veiculo as any).iniciado_em]);

  const { motoristas } = useStore();
  const [lightbox, setLightbox] = useState<{ tipo: 'condutor' | 'veiculo' } | null>(null);

  // Resolução dinâmica e reativa do motorista ativo (via polling de motorista_ativo_id ou motorista_id)
  const motoristaAtivo = useMemo(() => {
    const motId = veiculo.motorista_ativo_id || veiculo.motorista_id || veiculo.motorista?.id;
    if (!motId) return veiculo.motorista || null;
    const match = motoristas.find(m => String(m.id) === String(motId));
    return match || veiculo.motorista || null;
  }, [veiculo.motorista_ativo_id, veiculo.motorista_id, veiculo.motorista, motoristas]);

  const condutorNome = veiculo.motorista_ativo_nome || motoristaAtivo?.nome || 'Viatura Livre (Uso Compartilhado)';
  const condutorFoto = motoristaAtivo?.foto_url;

  const obterIniciais = (nome?: string) => {
    if (!nome) return 'CD';
    const partes = nome.trim().split(/\s+/);
    if (partes.length === 1) return partes[0].substring(0, 2).toUpperCase();
    return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
  };

  return (
    <div
      className={`w-80 md:w-96 bg-slate-950/92 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-2xl p-4 transition-all duration-300 ${
        modoTelao ? 'scale-110 origin-top-left border-sky-500/40 bg-slate-950/96' : ''
      } ${className}`}
    >
      {/* Header do Card com Miniatura da Viatura (42x42px), Dados e Badges */}
      <div className="flex items-start justify-between pb-3 border-b border-slate-800 gap-2">
        <div className="flex items-start gap-2.5">
          {/* Miniatura do Veículo (42x42px arredondada) */}
          <div
            onClick={() => setLightbox({ tipo: 'veiculo' })}
            className="w-[42px] h-[42px] rounded-xl overflow-hidden bg-slate-900 border border-slate-700/80 hover:border-sky-400/80 transition-all cursor-pointer flex-shrink-0 flex items-center justify-center group shadow-md"
            title="Clique para ampliar detalhes da viatura"
          >
            {veiculo.foto_url ? (
              <img
                src={veiculo.foto_url}
                alt={`${veiculo.marca} ${veiculo.modelo}`}
                className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-slate-900 text-sky-400 group-hover:text-sky-300">
                <Truck className="w-5 h-5" />
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-base md:text-lg font-black text-white tracking-wider">
                {veiculo.placa} - {veiculo.modelo}
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase border ${
                  veiculo.status_operacional === 'em_transito'
                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                    : veiculo.status_operacional === 'parado_ligado'
                    ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                    : veiculo.status_operacional === 'sem_comunicacao'
                    ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {veiculo.status_operacional === 'em_transito' ? 'Em Trânsito' :
                 veiculo.status_operacional === 'parado_ligado' ? 'Parado Ligado' :
                 veiculo.status_operacional === 'sem_comunicacao' ? 'Sem Comunicação' : 'Desligado'}
              </span>
            </div>

            {/* Badges de Rastreamento Híbrido: Fonte & Status Real de Conexão */}
            <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                {statusInfo.badgeFonte}
              </span>

              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex items-center gap-1 ${statusInfo.corBg} ${statusInfo.corTexto} ${statusInfo.corBorda}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.corPonto}`} />
                {statusInfo.label}
              </span>
            </div>

            {/* Exibição do Número de Patrimônio Público */}
            {veiculo.numero_patrimonio && (
              <div className="flex items-center gap-1.5 mt-1.5">
                <span className="text-[10px] font-mono font-bold text-amber-400 bg-amber-500/10 px-1.5 py-0.2 rounded border border-amber-500/20">
                  🏛️ {veiculo.numero_patrimonio}
                </span>
                {veiculo.departamento && (
                  <span className="text-[10px] font-bold text-sky-400 bg-sky-500/10 px-1.5 py-0.2 rounded border border-sky-500/20">
                    {veiculo.departamento.sigla}
                  </span>
                )}
              </div>
            )}

            <div className="text-xs text-slate-400 mt-1">
              {veiculo.marca} ({veiculo.ano})
            </div>
          </div>
        </div>

        <div className="flex flex-col items-end text-right">
          <div className="flex items-center gap-1 mb-1">
            {onEditar && (
              <button
                onClick={() => onEditar(veiculo)}
                className="text-amber-400 hover:text-amber-300 p-1 rounded-lg hover:bg-amber-500/10 border border-amber-500/30 transition-colors cursor-pointer flex items-center gap-1 text-[10px] font-bold px-1.5"
                title="Editar Viatura"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Editar</span>
              </button>
            )}
            {onFechar && (
              <button
                onClick={onFechar}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                title="Fechar painel da viatura"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <span className="text-[10px] font-mono text-slate-500">
            {statusInfo.ultimaColetaTexto}
          </span>
          <span className="text-xs font-mono text-slate-300">
            {veiculo.ultima_atualizacao}
          </span>
          {veiculo.precisao_gps && (
            <span className="text-[9px] font-mono text-sky-400 bg-sky-950/60 px-1 rounded mt-0.5 border border-sky-800/40">
              ±{veiculo.precisao_gps}m precisão
            </span>
          )}
        </div>
      </div>

      {/* Aviso de Permissão GPS se Rejeitada */}
      {gpsAviso && (
        <div className="mt-2 p-2.5 bg-amber-500/15 border border-amber-500/40 rounded-xl text-amber-300 text-[11px] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-400" />
            <span>Permissão de GPS necessária para rastreamento via celular. Ative a localização no navegador.</span>
          </div>
          {onFecharGpsAviso && (
            <button
              onClick={onFecharGpsAviso}
              className="p-1 text-amber-400 hover:text-white rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Condutor Atual Ativo com Miniatura Circular (36x36px) */}
      <div className="flex items-center justify-between py-2 border-b border-slate-800/80 text-xs">
        <div className="flex items-center gap-2.5 text-slate-300">
          {/* Miniatura Circular do Condutor (36x36px com borda ciano/esmeralda) */}
          <div
            onClick={() => setLightbox({ tipo: 'condutor' })}
            className="w-9 h-9 rounded-full overflow-hidden bg-slate-900 border-2 border-emerald-400/80 hover:border-cyan-400 transition-all cursor-pointer flex-shrink-0 flex items-center justify-center shadow-md group"
            title="Clique para ampliar detalhes do condutor"
          >
            {condutorFoto ? (
              <img
                src={condutorFoto}
                alt={condutorNome}
                className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-emerald-600 to-teal-500 text-white font-extrabold text-xs shadow-inner select-none">
                {obterIniciais(veiculo.motorista_ativo_nome || motoristaAtivo?.nome || condutorNome)}
              </div>
            )}
          </div>

          <div>
            <span className="text-[10px] text-slate-400 block font-medium">Condutor Atual:</span>
            <span className="font-bold text-white flex items-center gap-1">
              {veiculo.motorista_ativo_nome ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-emerald-300">{veiculo.motorista_ativo_nome}</span>
                </>
              ) : (
                condutorNome
              )}
            </span>
          </div>
        </div>
        {motoristaAtivo?.cnh_categoria && (
          <span className="font-mono text-[11px] text-slate-500">
            CNH {motoristaAtivo.cnh_categoria}
          </span>
        )}
      </div>

      {/* DESTAQUE OPERACIONAL CONDUTOR (Exclusivamente Celular GPS Móvel) */}
      {isExclusivoCelular && (
        <div className="mt-3 p-3 rounded-xl bg-gradient-to-r from-sky-950/60 to-slate-900 border border-sky-500/40 shadow-inner">
          <div className="flex items-center justify-between text-[11px] font-bold text-sky-400 mb-2 pb-1 border-b border-sky-500/20">
            <span className="flex items-center gap-1.5 uppercase tracking-wide">
              <Smartphone className="w-3.5 h-3.5 text-sky-400" />
              Telemetria Operacional (GPS Móvel)
            </span>
            <span className="text-[10px] bg-sky-500/20 text-sky-300 px-2 py-0.5 rounded-full border border-sky-500/30">
              Modo Celular
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            {/* Velocidade GPS com Destaque */}
            <div className="bg-slate-950/80 p-2 rounded-lg border border-slate-800">
              <span className="text-[9px] uppercase font-semibold text-slate-400 block mb-0.5">
                Velocidade GPS
              </span>
              <span className="text-base font-black font-mono text-white">
                {veiculo.ultima_velocidade}{' '}
                <span className="text-[10px] font-normal text-slate-400">km/h</span>
              </span>
            </div>

            {/* Status da Sessão (Em Turno) com Destaque */}
            <div className="bg-slate-950/80 p-2 rounded-lg border border-slate-800">
              <span className="text-[9px] uppercase font-semibold text-slate-400 block mb-0.5">
                Status Sessão
              </span>
              <span className={`text-[11px] font-bold block truncate ${
                veiculo.status_operacional === 'em_transito'
                  ? 'text-emerald-400'
                  : veiculo.status_operacional === 'parado_ligado'
                  ? 'text-amber-400'
                  : veiculo.status_operacional === 'disponivel'
                  ? 'text-sky-400'
                  : 'text-slate-400'
              }`}>
                {veiculo.status_operacional === 'em_transito'
                  ? '🟢 Em Turno'
                  : veiculo.status_operacional === 'parado_ligado'
                  ? '🟡 Parado Ligado'
                  : veiculo.status_operacional === 'disponivel'
                  ? '🔵 Disponível'
                  : '🔴 Desligado'}
              </span>
            </div>

            {/* Tempo Decorrido com Destaque */}
            <div className="bg-slate-950/80 p-2 rounded-lg border border-slate-800">
              <span className="text-[9px] uppercase font-semibold text-slate-400 block mb-0.5 flex items-center justify-center gap-1">
                <Clock className="w-2.5 h-2.5 text-sky-400" /> Decorrido
              </span>
              <span className="text-[11px] font-bold font-mono text-cyan-300 block truncate">
                {tempoDecorrido || (veiculo.motorista_ativo_id ? 'Em andamento' : '--')}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* SEÇÃO 1: Telemetria de Combustível (Consumo & Nível de Tanque) */}
      <div className="grid grid-cols-2 gap-2.5 pt-3">
        {/* ⛽ Consumo Instantâneo (km/L) */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800" title={isExclusivoCelular ? tooltipOBD : undefined}>
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase text-cyan-400">
              <Fuel className="w-3.5 h-3.5" /> Consumo (km/L)
            </span>
            {isExclusivoCelular ? (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700" title={tooltipOBD}>
                Requer OBD2
              </span>
            ) : (
              <span className="font-mono text-[9px] text-slate-400 capitalize">
                {veiculo.tipo_combustivel || 'Flex'}
              </span>
            )}
          </div>
          <div className="mt-1">
            {isExclusivoCelular ? (
              <div className="flex items-center gap-1.5" title={tooltipOBD}>
                <span className="font-mono text-base font-bold text-slate-500">--</span>
                <span className="text-[10px] text-slate-400 italic">Requer OBD2</span>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold font-mono bg-cyan-500/10 text-cyan-300 border border-cyan-500/30">
                ⛽ {telemetria.texto_consumo}
              </span>
            )}
          </div>
        </div>

        {/* 🛢️ Nível do Tanque */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800" title={isExclusivoCelular ? tooltipOBD : undefined}>
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase text-amber-400">
              <Droplet className="w-3.5 h-3.5" /> Nível Tanque
            </span>
            {isExclusivoCelular ? (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700" title={tooltipOBD}>
                Requer OBD2
              </span>
            ) : (
              <span className="font-mono font-bold text-white text-[11px]">
                {telemetria.nivel_tanque_pct}%
              </span>
            )}
          </div>
          {isExclusivoCelular ? (
            <div className="mt-1" title={tooltipOBD}>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-base font-bold text-slate-500">--</span>
                <span className="text-[10px] text-slate-400 italic">Requer OBD2</span>
              </div>
              <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden mt-1.5">
                <div className="h-full bg-slate-700" style={{ width: '0%' }} />
              </div>
            </div>
          ) : (
            <>
              <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden mt-2 border border-slate-700/60">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    telemetria.nivel_tanque_pct <= 15
                      ? 'bg-red-500'
                      : telemetria.nivel_tanque_pct <= 30
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                  }`}
                  style={{ width: `${telemetria.nivel_tanque_pct}%` }}
                />
              </div>
              <div className="text-[9px] text-slate-500 mt-1 flex justify-between font-mono">
                <span>Tanque: {telemetria.nivel_tanque_pct}%</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* SEÇÃO 2: Sensores de Saúde do Motor & ECU */}
      <div className="grid grid-cols-2 gap-2.5 pt-2.5">
        {/* Velocidade GPS */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase">
              <Gauge className="w-3.5 h-3.5 text-sky-400" /> Velocidade GPS
            </span>
            <span className="font-mono text-[9px] text-slate-500">km/h</span>
          </div>
          <div className="text-xl font-black text-white font-mono">
            {veiculo.ultima_velocidade}{' '}
            <span className="text-xs font-normal text-slate-400">km/h</span>
          </div>
        </div>

        {/* 🌡️ Temperatura do Motor */}
        <div
          className={`p-2.5 rounded-xl border transition-all ${
            isExclusivoCelular
              ? 'bg-slate-900/90 border-slate-800'
              : telemetria.temperatura_status === 'critico'
              ? 'bg-red-950/60 border-red-500/80 shadow-lg shadow-red-950/50 animate-pulse'
              : telemetria.temperatura_status === 'alerta'
              ? 'bg-amber-950/40 border-amber-500/50'
              : 'bg-slate-900/90 border-slate-800'
          }`}
          title={isExclusivoCelular ? tooltipOBD : undefined}
        >
          <div className="flex items-center justify-between text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase text-slate-400">
              <Thermometer
                className={`w-3.5 h-3.5 ${
                  isExclusivoCelular
                    ? 'text-slate-500'
                    : telemetria.temperatura_status === 'critico'
                    ? 'text-red-400'
                    : telemetria.temperatura_status === 'alerta'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              />
              Temp. Motor
            </span>
            {isExclusivoCelular ? (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700" title={tooltipOBD}>
                Requer OBD2
              </span>
            ) : telemetria.temperatura_status === 'critico' ? (
              <span className="text-[9px] font-black uppercase text-red-400 bg-red-900/60 px-1 rounded animate-pulse">
                Superaquecimento
              </span>
            ) : telemetria.temperatura_status === 'alerta' ? (
              <span className="text-[9px] font-bold uppercase text-amber-400 bg-amber-900/40 px-1 rounded">
                Atenção
              </span>
            ) : (
              <span className="text-[9px] font-bold uppercase text-emerald-400 bg-emerald-950/60 px-1 rounded">
                Normal
              </span>
            )}
          </div>
          {isExclusivoCelular ? (
            <div className="flex items-center gap-1.5 mt-1" title={tooltipOBD}>
              <span className="font-mono text-base font-bold text-slate-500">--</span>
              <span className="text-[10px] text-slate-400 italic">Requer OBD2</span>
            </div>
          ) : (
            <div
              className={`text-xl font-black font-mono ${
                telemetria.temperatura_status === 'critico'
                  ? 'text-red-400'
                  : telemetria.temperatura_status === 'alerta'
                  ? 'text-amber-400'
                  : 'text-emerald-400'
              }`}
            >
              {telemetria.temperatura_motor}{' '}
              <span className="text-xs font-normal">°C</span>
            </div>
          )}
        </div>

        {/* 🔋 Bateria / Alternador (V) */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800" title={isExclusivoCelular ? tooltipOBD : undefined}>
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase">
              <BatteryCharging className="w-3.5 h-3.5 text-amber-400" /> Tensão Bateria
            </span>
            {isExclusivoCelular ? (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700" title={tooltipOBD}>
                Requer OBD2
              </span>
            ) : (
              <span className="font-mono text-[9px] text-slate-500">Volts</span>
            )}
          </div>
          {isExclusivoCelular ? (
            <div className="flex items-center gap-1.5 mt-1" title={tooltipOBD}>
              <span className="font-mono text-base font-bold text-slate-500">--</span>
              <span className="text-[10px] text-slate-400 italic">Requer OBD2</span>
            </div>
          ) : (
            <div className="text-xl font-black text-white font-mono">
              {telemetria.tensao_v.toFixed(1)}{' '}
              <span className="text-xs font-normal text-slate-400">V</span>
            </div>
          )}
        </div>

        {/* Status da Ignição & RPM */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800" title={isExclusivoCelular ? tooltipOBD : undefined}>
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase">
              <Key className="w-3.5 h-3.5 text-purple-400" /> Ignição
            </span>
            <span className="font-mono text-[10px] text-slate-500">
              {isExclusivoCelular ? 'Requer OBD2' : `${telemetria.rpm} rpm`}
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                (veiculo.status_operacional === 'em_transito' || veiculo.status_operacional === 'parado_ligado' || veiculo.ultima_ignicao)
                  ? 'bg-emerald-400 shadow-sm shadow-emerald-400'
                  : 'bg-slate-600'
              }`}
            />
            <span className="text-sm font-bold text-white uppercase">
              {(veiculo.status_operacional === 'em_transito' || veiculo.status_operacional === 'parado_ligado' || veiculo.ultima_ignicao) ? 'Ligada' : 'Desligada'}
            </span>
          </div>
        </div>
      </div>

      {/* Rumo e Odômetro */}
      <div className="flex items-center justify-between pt-3 mt-1 border-t border-slate-800/80 text-[11px] text-slate-400">
        <span className="flex items-center gap-1">
          <Compass className="w-3.5 h-3.5 text-slate-500" />
          Rumo: <strong className="text-slate-200">{veiculo.ultimo_rumo}°</strong>
        </span>
        <span>
          Odômetro: <strong className="text-slate-200 font-mono">{(veiculo.odometro_km ?? 0).toLocaleString('pt-BR')} km</strong>
        </span>
      </div>

      {/* Painel Operacional de Turno & Condução */}
      <div className="mt-3 pt-2.5 border-t border-slate-800/90 flex items-center justify-between gap-2">
        {isEmConducao || veiculo.motorista_ativo_id ? (
          <div className="flex items-center justify-between w-full bg-emerald-950/40 p-2.5 rounded-xl border border-emerald-500/30">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
              <div>
                <span className="text-[11px] font-bold text-emerald-300 block">
                  {statusInfo.badgeFonte} Ativo
                </span>
                <span className="text-[9px] text-emerald-400/80">
                  {veiculo.motorista_ativo_nome ? `Condutor: ${veiculo.motorista_ativo_nome}` : `Sessão: ${usuarioNome || 'Ativa'}`}
                  {queueLength > 0 ? ` • Fila: ${queueLength} ponto(s)` : ' • Sincronizado'}
                </span>
              </div>
            </div>
            {onFinalizarTurno && (
              <button
                onClick={() => onFinalizarTurno(veiculo.id)}
                className="px-2.5 py-1.5 text-[10px] font-bold text-rose-300 hover:text-white bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 rounded-lg cursor-pointer flex items-center gap-1 transition-colors"
              >
                <LogOut className="w-3 h-3" />
                <span>Liberar Viatura</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between w-full bg-slate-900/60 p-2 rounded-xl border border-slate-800">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              {veiculo.tipo_fonte_rastreamento === 'obd_bluetooth' ? (
                <Bluetooth className="w-3.5 h-3.5 text-blue-400" />
              ) : (
                <Smartphone className="w-3.5 h-3.5 text-sky-400" />
              )}
              <span className="text-slate-300 font-medium">Turno / Condução:</span>
            </div>
            <div className="flex items-center gap-1.5">
              {onAssumirTurno && (
                <button
                  onClick={() => onAssumirTurno(veiculo.id)}
                  className="px-2.5 py-1 text-[10px] font-bold text-sky-300 hover:text-white bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/30 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Assumir Viatura</span>
                </button>
              )}
              {onInjetarPontoTeste && (
                <button
                  onClick={() => onInjetarPontoTeste(veiculo.id)}
                  title="Injeta coordenada teste no dispositivo para validação offline e sincronização D1"
                  className="px-2 py-1 text-[10px] font-semibold text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700 cursor-pointer"
                >
                  + Ponto
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Lightbox / Zoom Modal com Detalhes Ampliados */}
      {lightbox && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-fadeIn"
          onClick={() => setLightbox(null)}
        >
          <div 
            className="bg-slate-900 border border-slate-700/80 rounded-3xl p-6 max-w-sm w-full shadow-2xl relative space-y-4 animate-scaleUp"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                {lightbox.tipo === 'condutor' ? (
                  <>
                    <UserCheck className="w-4 h-4 text-emerald-400" />
                    <span>Ficha do Condutor</span>
                  </>
                ) : (
                  <>
                    <Truck className="w-4 h-4 text-sky-400" />
                    <span>Ficha da Viatura</span>
                  </>
                )}
              </span>
              <button
                onClick={() => setLightbox(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {lightbox.tipo === 'condutor' ? (
              <div className="space-y-4">
                <div className="flex justify-center">
                  {condutorFoto ? (
                    <img
                      src={condutorFoto}
                      alt={condutorNome}
                      className="w-40 h-40 rounded-full object-cover border-4 border-emerald-400/90 shadow-2xl shadow-emerald-500/20"
                    />
                  ) : (
                    <div className="w-40 h-40 rounded-full bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-500 border-4 border-emerald-400/80 flex flex-col items-center justify-center text-white shadow-2xl shadow-emerald-500/25 select-none">
                      <span className="text-4xl font-black tracking-wider">
                        {obterIniciais(veiculo.motorista_ativo_nome || motoristaAtivo?.nome || condutorNome)}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-100/90 mt-1">Foto não cadastrada</span>
                    </div>
                  )}
                </div>

                <div className="bg-slate-950/80 rounded-2xl p-4 border border-slate-800 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Nome:</span>
                    <span className="font-bold text-white text-right">{motoristaAtivo?.nome || condutorNome}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">CPF:</span>
                    <span className="font-mono text-slate-200">{motoristaAtivo?.cpf || 'Não informado'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">CNH:</span>
                    <span className="font-mono text-slate-200">
                      {motoristaAtivo?.cnh_numero ? `${motoristaAtivo.cnh_numero} (Cat. ${motoristaAtivo.cnh_categoria || 'D'})` : 'Não informada'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Lotação / Órgão:</span>
                    <span className="font-semibold text-sky-400 text-right">
                      {motoristaAtivo?.departamento_sigla || motoristaAtivo?.departamento_nome || veiculo.departamento?.sigla || 'Frota Geral'}
                    </span>
                  </div>
                  {motoristaAtivo?.telefone && (
                    <div className="flex justify-between">
                      <span className="text-slate-400">Telefone:</span>
                      <span className="font-mono text-slate-200">{motoristaAtivo.telefone}</span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex justify-center">
                  {veiculo.foto_url ? (
                    <img
                      src={veiculo.foto_url}
                      alt={veiculo.modelo}
                      className="w-full h-44 rounded-2xl object-cover border-2 border-sky-400 shadow-2xl shadow-sky-500/20"
                    />
                  ) : (
                    <div className="w-full h-44 rounded-2xl bg-slate-950 border-2 border-dashed border-slate-800 flex flex-col items-center justify-center text-slate-500">
                      <Truck className="w-16 h-16 mb-2 text-slate-600" />
                      <span className="text-xs">Foto da viatura não cadastrada</span>
                    </div>
                  )}
                </div>

                <div className="bg-slate-950/80 rounded-2xl p-4 border border-slate-800 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Placa:</span>
                    <span className="font-mono font-bold text-white text-sm">{veiculo.placa}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Modelo / Marca:</span>
                    <span className="font-semibold text-slate-200">{veiculo.marca} {veiculo.modelo} ({veiculo.ano})</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Chassi:</span>
                    <span className="font-mono text-slate-200">{veiculo.chassi || 'Não informado'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Órgão / Secretaria:</span>
                    <span className="font-semibold text-sky-400">
                      {veiculo.departamento?.nome || (veiculo.numero_patrimonio ? `Patrimônio: ${veiculo.numero_patrimonio}` : 'Geral')}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Combustível:</span>
                    <span className="text-slate-200">{veiculo.tipo_combustivel}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
