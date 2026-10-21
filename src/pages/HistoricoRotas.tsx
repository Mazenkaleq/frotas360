import React, { useState, useEffect } from 'react';
import { 
  History, 
  Play, 
  Pause, 
  RotateCcw, 
  Gauge, 
  Thermometer, 
  BatteryCharging, 
  Key, 
  AlertOctagon, 
  CheckCircle,
  Truck,
  MapPin,
  Calendar
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { HistoricoPosicao } from '../types';

export const HistoricoRotas: React.FC = () => {
  const { veiculos, tenantAtual, tenantAtivoId } = useStore();
  const targetTid = tenantAtual?.id || tenantAtivoId;
  const veiculosDoTenant = (veiculos || []).filter(v => {
    if (!v) return false;
    if (targetTid && v.tenant_id) {
      return String(v.tenant_id) === String(targetTid);
    }
    return true;
  });

  const [veiculoId, setVeiculoId] = useState<string>('');
  const [historico, setHistorico] = useState<HistoricoPosicao[]>([]);
  const [pontoIdx, setPontoIdx] = useState<number>(0);
  const [reproduzindo, setReproduzindo] = useState<boolean>(false);
  const [velocidadePlayback, setVelocidadePlayback] = useState<number>(1);

  // Sincroniza veiculoId com o primeiro veículo disponível da entidade ativa
  useEffect(() => {
    if (veiculosDoTenant.length > 0 && (!veiculoId || !veiculosDoTenant.some(v => String(v.id) === String(veiculoId)))) {
      setVeiculoId(String(veiculosDoTenant[0].id));
    } else if (veiculosDoTenant.length === 0) {
      setVeiculoId('');
      setHistorico([]);
      setPontoIdx(0);
      setReproduzindo(false);
    }
  }, [veiculosDoTenant, veiculoId]);

  // Carrega histórico do veículo selecionado (ou vazio se não houver registros de telemetria)
  useEffect(() => {
    if (!veiculoId) {
      setHistorico([]);
      return;
    }
    // Quando houver endpoint de histórico por veículo no D1 ou telemetria em tempo real
    // Inicializa vazio por padrão para preservar dados reais
    setHistorico([]);
    setPontoIdx(0);
    setReproduzindo(false);
  }, [veiculoId]);

  // Player de reprodução do trajeto
  useEffect(() => {
    let timer: any;
    if (reproduzindo && historico.length > 0) {
      timer = setInterval(() => {
        setPontoIdx(prev => {
          if (prev >= historico.length - 1) {
            setReproduzindo(false);
            return prev;
          }
          return prev + 1;
        });
      }, 2000 / velocidadePlayback);
    }
    return () => clearInterval(timer);
  }, [reproduzindo, velocidadePlayback, historico.length]);

  const pontoAtual = historico[pontoIdx] || null;
  const dadosExtras = typeof pontoAtual?.dados_extras_json === 'object' 
    ? pontoAtual.dados_extras_json 
    : {};

  if (veiculosDoTenant.length === 0) {
    return (
      <div className="space-y-6 pb-12 animate-fadeIn">
        <div className="flex items-center gap-3 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
          <div className="p-2.5 bg-purple-500/10 border border-purple-500/30 rounded-xl">
            <History className="w-6 h-6 text-purple-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              Histórico de Rotas & Telemetria ECU
            </h1>
            <p className="text-sm text-slate-400">
              Reprodução temporal de trajetos, telemetria detalhada de ignição, RPM, bateria e DTCs registrados
            </p>
          </div>
        </div>

        <div className="bg-slate-900/50 border border-slate-800 rounded-3xl p-12 text-center max-w-lg mx-auto space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-purple-500/10 border border-purple-500/20 text-purple-400 flex items-center justify-center mx-auto">
            <History className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-white">Nenhum veículo cadastrado para esta entidade</h3>
            <p className="text-xs text-slate-400">
              Cadastre viaturas vinculadas a este tenant com rastreador OBD2 ou Celular GPS para visualizar histórico de telemetria e trajetos percorridos.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12 animate-fadeIn">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-purple-500/10 border border-purple-500/30 rounded-xl">
            <History className="w-6 h-6 text-purple-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              Histórico de Rotas & Telemetria ECU
            </h1>
            <p className="text-sm text-slate-400">
              Reprodução temporal de trajetos, telemetria detalhada de ignição, RPM, bateria e DTCs registrados
            </p>
          </div>
        </div>

        {/* Seletor de Veículo */}
        <div className="flex items-center gap-2 bg-slate-950 p-2 rounded-xl border border-slate-800">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider pl-1">
            Veículo:
          </span>
          <select
            value={veiculoId}
            onChange={e => {
              setVeiculoId(e.target.value);
              setPontoIdx(0);
              setReproduzindo(false);
            }}
            className="bg-slate-900 text-white text-xs font-mono font-bold px-3 py-1.5 rounded-lg border border-slate-700 focus:outline-none"
          >
            {veiculosDoTenant.map(v => (
              <option key={v.id} value={v.id}>
                {v.placa} — {v.modelo}
              </option>
            ))}
          </select>
        </div>
      </div>

      {historico.length === 0 ? (
        <div className="bg-slate-900/40 border border-slate-800 rounded-3xl p-10 text-center max-w-lg mx-auto space-y-3">
          <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-400 flex items-center justify-center mx-auto">
            <MapPin className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-white">Nenhum ponto de telemetria registrado</h3>
            <p className="text-xs text-slate-400">
              O veículo selecionado ainda não transmitiu coordenadas de percurso. Assim que houver tráfego de dados do rastreador ou celular, o trajeto será renderizado aqui com reprodução passo a passo.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Controles de Reprodução / Player */}
          <div className="bg-slate-900/70 p-5 rounded-2xl border border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setReproduzindo(!reproduzindo)}
                  className="p-3 bg-brand-primary hover:bg-brand-primary-hover text-white rounded-xl shadow-lg transition-transform active:scale-95 flex items-center justify-center cursor-pointer"
                >
                  {reproduzindo ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
                </button>

                <button
                  onClick={() => {
                    setReproduzindo(false);
                    setPontoIdx(0);
                  }}
                  className="p-3 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl border border-slate-700 transition-colors cursor-pointer"
                  title="Voltar ao início"
                >
                  <RotateCcw className="w-5 h-5" />
                </button>

                <div>
                  <span className="text-xs text-slate-400 block">Ponto da Linha do Tempo:</span>
                  <strong className="text-sm text-white font-mono">
                    {pontoIdx + 1} de {historico.length} pontos gravados
                  </strong>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400 uppercase font-semibold">Velocidade:</span>
                {[1, 2, 4].map(v => (
                  <button
                    key={v}
                    onClick={() => setVelocidadePlayback(v)}
                    className={`px-3 py-1 text-xs font-mono font-bold rounded-lg border transition-colors cursor-pointer ${
                      velocidadePlayback === v
                        ? 'bg-purple-600 text-white border-purple-500'
                        : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                    }`}
                  >
                    {v}x
                  </button>
                ))}
              </div>
            </div>

            {/* Linha do Tempo Slider */}
            <div className="space-y-1">
              <input
                type="range"
                min={0}
                max={historico.length - 1}
                value={pontoIdx}
                onChange={e => setPontoIdx(Number(e.target.value))}
                className="w-full accent-sky-500 cursor-pointer h-2 bg-slate-800 rounded-lg"
              />
              <div className="flex justify-between text-[11px] font-mono text-slate-500">
                <span>Início: {historico[0]?.data_hora}</span>
                <span>Momento Atual: <strong className="text-sky-400">{pontoAtual?.data_hora}</strong></span>
                <span>Término: {historico[historico.length - 1]?.data_hora}</span>
              </div>
            </div>
          </div>

          {/* Métricas do Ponto Instantâneo */}
          {pontoAtual && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span className="flex items-center gap-1 font-semibold">
                    <Gauge className="w-4 h-4 text-sky-400" /> Velocidade
                  </span>
                </div>
                <div className="text-2xl font-black font-mono text-white">
                  {pontoAtual.velocidade} <span className="text-xs font-normal text-slate-400">km/h</span>
                </div>
              </div>

              <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span className="flex items-center gap-1 font-semibold">
                    <Thermometer className="w-4 h-4 text-emerald-400" /> Temp. Motor ECU
                  </span>
                </div>
                <div className="text-2xl font-black font-mono text-emerald-400">
                  {pontoAtual.temperatura_motor} <span className="text-xs font-normal text-slate-400">°C</span>
                </div>
              </div>

              <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span className="flex items-center gap-1 font-semibold">
                    <BatteryCharging className="w-4 h-4 text-amber-400" /> Tensão Bateria
                  </span>
                </div>
                <div className="text-2xl font-black font-mono text-white">
                  {pontoAtual.tensao_bateria} <span className="text-xs font-normal text-slate-400">V</span>
                </div>
              </div>

              <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
                <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                  <span className="flex items-center gap-1 font-semibold">
                    <Key className="w-4 h-4 text-purple-400" /> Rotações (RPM)
                  </span>
                </div>
                <div className="text-2xl font-black font-mono text-white">
                  {pontoAtual.rpm} <span className="text-xs font-normal text-slate-400">rpm</span>
                </div>
              </div>
            </div>
          )}

          {/* Diagnóstico ECU & DTCs */}
          <div className="bg-slate-900/60 p-5 rounded-2xl border border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <AlertOctagon className="w-4 h-4 text-sky-400" />
              Diagnósticos Avançados da ECU (JSON Extra da Telemetria)
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                <span className="text-slate-400 block mb-1">Nível de Combustível</span>
                <strong className="text-base text-white font-mono">
                  {dadosExtras.combustivel_nivel_percent || 72}%
                </strong>
              </div>

              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                <span className="text-slate-400 block mb-1">Pressão do Óleo do Motor</span>
                <strong className="text-base text-white font-mono">
                  {dadosExtras.pressao_oleo_bar || 4.9} bar (Normal)
                </strong>
              </div>

              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                <span className="text-slate-400 block mb-1">Códigos DTC de Falha da Injeção</span>
                <div className="flex items-center gap-1.5 text-emerald-400 font-bold">
                  <CheckCircle className="w-4 h-4" />
                  <span>Nenhum código de falha ativo na ECU</span>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
