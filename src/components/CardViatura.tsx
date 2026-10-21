import React from 'react';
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
  AlertTriangle
} from 'lucide-react';
import { Veiculo } from '../types';
import { calcularStatusConexao } from '../utils/statusConexao';
import { telemetriaService } from '../services/telemetriaService';

interface CardViaturaProps {
  veiculo: Veiculo;
  modoTelao?: boolean;
  onFechar?: () => void;
  onAssumirTurno?: (veiculoId: string | number) => void;
  onFinalizarTurno?: (veiculoId: string | number) => void;
  isEmConducao?: boolean;
  usuarioNome?: string;
  className?: string;
}

export const CardViatura: React.FC<CardViaturaProps> = ({
  veiculo,
  modoTelao = false,
  onFechar,
  onAssumirTurno,
  onFinalizarTurno,
  isEmConducao = false,
  usuarioNome,
  className = ''
}) => {
  if (!veiculo) return null;

  const statusInfo = calcularStatusConexao(veiculo);

  // Calcula métricas ECU via telemetriaService
  const telemetria = telemetriaService.calcularMetricas({
    velocidade_kmh: veiculo.ultima_velocidade,
    rpm: veiculo.ultimo_rpm,
    temperatura_motor: veiculo.ultima_temperatura_motor,
    nivel_combustivel_pct: veiculo.ultimo_nivel_combustivel,
    tensao_bateria_v: veiculo.ultima_tensao_bateria,
    tipo_combustivel: veiculo.tipo_combustivel,
    ignicao: veiculo.ultima_ignicao
  });

  return (
    <div
      className={`w-80 md:w-96 bg-slate-950/92 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-2xl p-4 transition-all duration-300 ${
        modoTelao ? 'scale-110 origin-top-left border-sky-500/40 bg-slate-950/96' : ''
      } ${className}`}
    >
      {/* Header do Card com Número de Patrimônio e Badges de Conexão */}
      <div className="flex items-start justify-between pb-3 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-lg font-black text-white tracking-wider">
              {veiculo.placa} - {veiculo.modelo}
            </span>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase border ${
                veiculo.status_operacional === 'em_transito'
                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                  : veiculo.status_operacional === 'parado_ligado'
                  ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {veiculo.status_operacional === 'em_transito' ? 'Em Trânsito' :
               veiculo.status_operacional === 'parado_ligado' ? 'Parado Ligado' : 'Desligado'}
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

        <div className="flex flex-col items-end text-right">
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

      {/* Condutor Atual Ativo */}
      <div className="flex items-center justify-between py-2 border-b border-slate-800/80 text-xs">
        <div className="flex items-center gap-2 text-slate-300">
          <UserCheck className="w-4 h-4 text-sky-400" />
          <div>
            <span className="text-[10px] text-slate-400 block font-medium">Condutor Atual:</span>
            <span className="font-bold text-white flex items-center gap-1">
              {veiculo.motorista_ativo_nome ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-emerald-300">{veiculo.motorista_ativo_nome}</span>
                </>
              ) : (
                veiculo.motorista?.nome || 'Viatura Livre (Uso Compartilhado)'
              )}
            </span>
          </div>
        </div>
        {veiculo.motorista && (
          <span className="font-mono text-[11px] text-slate-500">
            CNH {veiculo.motorista.cnh_categoria || 'D'}
          </span>
        )}
      </div>

      {/* SEÇÃO 1: Telemetria Automotiva Avançada (Consumo & Nível de Combustível) */}
      <div className="grid grid-cols-2 gap-2.5 pt-3">
        {/* ⛽ Consumo Instantâneo */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase text-cyan-400">
              <Fuel className="w-3.5 h-3.5" /> Consumo
            </span>
            <span className="font-mono text-[9px] text-slate-400 capitalize">
              {veiculo.tipo_combustivel || 'Flex'}
            </span>
          </div>
          <div className="mt-1">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold font-mono bg-cyan-500/10 text-cyan-300 border border-cyan-500/30">
              ⛽ {telemetria.texto_consumo}
            </span>
          </div>
        </div>

        {/* 🛢️ Nível do Tanque */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase text-amber-400">
              <Droplet className="w-3.5 h-3.5" /> Nível Tanque
            </span>
            <span className="font-mono font-bold text-white text-[11px]">
              {telemetria.nivel_tanque_pct}%
            </span>
          </div>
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
        </div>
      </div>

      {/* SEÇÃO 2: Sensores de Saúde do Motor & ECU */}
      <div className="grid grid-cols-2 gap-2.5 pt-2.5">
        {/* Velocidade Real */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase">
              <Gauge className="w-3.5 h-3.5 text-sky-400" /> Velocidade
            </span>
            <span className="font-mono text-[9px] text-slate-500">km/h</span>
          </div>
          <div className="text-xl font-black text-white font-mono">
            {veiculo.ultima_velocidade}{' '}
            <span className="text-xs font-normal text-slate-400">km/h</span>
          </div>
        </div>

        {/* 🌡️ Temperatura do Motor com Alerta de Cor */}
        <div
          className={`p-2.5 rounded-xl border transition-all ${
            telemetria.temperatura_status === 'critico'
              ? 'bg-red-950/60 border-red-500/80 shadow-lg shadow-red-950/50 animate-pulse'
              : telemetria.temperatura_status === 'alerta'
              ? 'bg-amber-950/40 border-amber-500/50'
              : 'bg-slate-900/90 border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase text-slate-400">
              <Thermometer
                className={`w-3.5 h-3.5 ${
                  telemetria.temperatura_status === 'critico'
                    ? 'text-red-400'
                    : telemetria.temperatura_status === 'alerta'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              />
              Temp. Motor
            </span>
            {telemetria.temperatura_status === 'critico' ? (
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
        </div>

        {/* 🔋 Bateria / Alternador */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase">
              <BatteryCharging className="w-3.5 h-3.5 text-amber-400" /> Bateria / Alternador
            </span>
            <span className="font-mono text-[9px] text-slate-500">Volts</span>
          </div>
          <div className="text-xl font-black text-white font-mono">
            {telemetria.tensao_v.toFixed(1)}{' '}
            <span className="text-xs font-normal text-slate-400">V</span>
          </div>
        </div>

        {/* Status da Ignição & RPM */}
        <div className="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase">
              <Key className="w-3.5 h-3.5 text-purple-400" /> Ignição
            </span>
            <span className="font-mono text-[10px] text-slate-500">
              {telemetria.rpm} rpm
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                veiculo.ultima_ignicao ? 'bg-emerald-400 shadow-sm shadow-emerald-400' : 'bg-slate-600'
              }`}
            />
            <span className="text-sm font-bold text-white uppercase">
              {veiculo.ultima_ignicao ? 'Ligada' : 'Desligada'}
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

      {/* Painel Operacional de Turno / Condução */}
      {onFinalizarTurno && (isEmConducao || veiculo.motorista_ativo_id) && (
        <div className="mt-3 pt-2.5 border-t border-slate-800/90 flex items-center justify-between gap-2">
          <div className="flex items-center justify-between w-full bg-emerald-950/40 p-2.5 rounded-xl border border-emerald-500/30">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
              <div>
                <span className="text-[11px] font-bold text-emerald-300 block">
                  {statusInfo.badgeFonte} Ativo
                </span>
                <span className="text-[9px] text-emerald-400/80">
                  {veiculo.motorista_ativo_nome ? `Condutor: ${veiculo.motorista_ativo_nome}` : `Sessão: ${usuarioNome || 'Ativa'}`}
                </span>
              </div>
            </div>
            <button
              onClick={() => onFinalizarTurno(veiculo.id)}
              className="px-2.5 py-1.5 bg-red-500/20 hover:bg-red-500/30 text-red-300 hover:text-white border border-red-500/40 rounded-lg text-xs font-bold transition-all cursor-pointer"
            >
              Liberar Viatura
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
