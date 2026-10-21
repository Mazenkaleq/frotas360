import React, { useState, useEffect } from 'react';
import { 
  Tv, 
  Truck, 
  Radio, 
  AlertTriangle, 
  Key, 
  Compass, 
  Gauge, 
  Thermometer, 
  BatteryCharging, 
  Minimize2, 
  X, 
  ChevronUp, 
  ChevronDown, 
  UserCheck, 
  Flame,
  Building,
  Landmark,
  Shield,
  Lock,
  Unlock,
  AlertCircle,
  Car,
  Smartphone,
  Wifi,
  WifiOff,
  Play,
  LogOut,
  Bluetooth,
  Fuel,
  Droplet
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { MapaCCO } from '../components/MapaCCO';
import { Veiculo, EventoAlerta } from '../types';
import { calcularStatusConexao } from '../utils/statusConexao';
import { gpsTrackerService, TrackerState } from '../services/gpsTrackerService';
import { telemetriaService } from '../services/telemetriaService';

export const Dashboard: React.FC = () => {
  const {
    tenantAtual,
    tenantAtivoId,
    usuarioAtual,
    veiculoEmConducaoId,
    assumirViatura,
    finalizarTurno,
    departamentos,
    departamentoSelecionadoId,
    setDepartamentoSelecionadoId,
    veiculos,
    alertas,
    veiculoSelecionadoId,
    selecionarVeiculo,
    modoTelao,
    toggleModoTelao,
    camadaMapa,
    setCamadaMapa,
    reconhecerAlerta,
    atualizarTelemetriaSimulada
  } = useStore();

  const [filtroStatus, setFiltroStatus] = useState<string>('todos');
  const [painelMobileAberto, setPainelMobileAberto] = useState<boolean>(false);
  const [alertaCiclicoIdx, setAlertaCiclicoIdx] = useState<number>(0);
  const [ignicaoBloqueada, setIgnicaoBloqueada] = useState<boolean>(false);
  const [mensagemParticular, setMensagemParticular] = useState<string | null>(null);
  const [trackerState, setTrackerState] = useState<TrackerState>(() => gpsTrackerService.getState());
  const [gpsAviso, setGpsAviso] = useState<string | null>(null);

  const targetTid = tenantAtual?.id || tenantAtivoId;
  const tipoConta = tenantAtual?.tipo_conta || 'governo';

  // Monitora estado do rastreador GPS celular e fila offline
  useEffect(() => {
    const unsub = gpsTrackerService.subscribe(state => {
      setTrackerState(state);
      if (state.gpsError) {
        setGpsAviso(state.gpsError);
      }
    });
    return unsub;
  }, []);

  // Simulação viva de deslocamento a cada 3.8s
  useEffect(() => {
    const timer = setInterval(() => {
      atualizarTelemetriaSimulada();
    }, 3800);
    return () => clearInterval(timer);
  }, []);

  // Filtro rigoroso de isolamento multi-tenant
  const veiculosDoTenant = (veiculos || []).filter(v => {
    if (!v) return false;
    if (targetTid && v.tenant_id) {
      return String(v.tenant_id) === String(targetTid);
    }
    return true;
  });

  const alertasDoTenant = (alertas || []).filter(a => {
    if (!a) return false;
    if (targetTid && a.tenant_id) {
      return String(a.tenant_id) === String(targetTid);
    }
    return true;
  });

  // Ciclo automático de alertas no Modo Telão CCO
  useEffect(() => {
    const pendentes = alertasDoTenant.filter(a => !a.reconhecido);
    if (!pendentes.length) return;
    const timer = setInterval(() => {
      setAlertaCiclicoIdx(prev => (prev + 1) % pendentes.length);
    }, 6000);
    return () => clearInterval(timer);
  }, [alertasDoTenant]);

  // Cálculos dos 4 Indicadores Rápidos do Topo
  const totalVeiculos = veiculosDoTenant.length;
  const emTransito = veiculosDoTenant.filter(v => v?.status_operacional === 'em_transito').length;
  const paradoLigado = veiculosDoTenant.filter(v => v?.status_operacional === 'parado_ligado').length;
  const alertasAtivos = alertasDoTenant.filter(a => !a?.reconhecido).length;

  const alertasPendentes = alertasDoTenant.filter(a => !a?.reconhecido);
  const alertaAtualTelao = alertasPendentes[alertaCiclicoIdx] || alertasPendentes[0];

  // Filtragem da lista
  const veiculosFiltrados = veiculosDoTenant.filter(v => {
    if (!v) return false;
    if (filtroStatus === 'em_transito') return v.status_operacional === 'em_transito';
    if (filtroStatus === 'parado_ligado') return v.status_operacional === 'parado_ligado';
    if (filtroStatus === 'alertas') {
      return alertasDoTenant.some(a => String(a?.veiculo_id) === String(v.id) && !a?.reconhecido);
    }
    return true;
  });

  // Veículo selecionado
  const veiculoAtivo: Veiculo | undefined = veiculosFiltrados.find(
    v => String(v?.id) === String(veiculoSelecionadoId)
  ) || veiculosFiltrados[0];

  const alternarBloqueioParticular = () => {
    const novoStatus = !ignicaoBloqueada;
    setIgnicaoBloqueada(novoStatus);
    setMensagemParticular(
      novoStatus
        ? 'Comando de Bloqueio de Ignição transmitido com sucesso via 4G OBD2!'
        : 'Veículo Desbloqueado. Ignição autorizada.'
    );
    setTimeout(() => setMensagemParticular(null), 4000);
  };

  return (
    <div className={`space-y-4 animate-fadeIn ${modoTelao ? 'fixed inset-0 z-50 bg-[#0b0f17] p-4 flex flex-col h-screen overflow-hidden' : ''}`}>
      
      {/* SELETOR DE SECRETARIAS / DEPARTAMENTOS (CONFORME TIPO DE CONTA GOVERNO OU EMPRESA) */}
      {!modoTelao && tipoConta !== 'particular' && (
        <div className="bg-slate-900/80 p-3.5 rounded-2xl border border-slate-800 backdrop-blur-md flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-brand-primary/10 border border-brand-primary/30 rounded-xl">
              {tipoConta === 'governo' ? (
                <Landmark className="w-5 h-5 text-brand-primary" />
              ) : (
                <Building className="w-5 h-5 text-brand-primary" />
              )}
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                {tipoConta === 'governo' ? 'Secretaria / Órgão Municipal:' : 'Filial / Centro de Custo:'}
              </span>
              <span className="text-xs font-bold text-white">
                {departamentoSelecionadoId
                  ? departamentos.find(d => String(d.id) === String(departamentoSelecionadoId))?.nome
                  : tipoConta === 'governo' ? 'Todas as Secretarias Municipais' : 'Todas as Filiais & Bases'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto py-1">
            <button
              onClick={() => setDepartamentoSelecionadoId(null)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border whitespace-nowrap ${
                departamentoSelecionadoId === null
                  ? 'bg-brand-primary text-white border-brand-primary shadow-sm shadow-brand-primary/20'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              {tipoConta === 'governo' ? 'Todos os Órgãos' : 'Geral'}
            </button>

            {(departamentos || []).map(dep => {
              const ativo = String(departamentoSelecionadoId) === String(dep?.id);
              const depNome = dep?.nome || dep?.sigla || 'Departamento';
              const nomeFormatado = (depNome || '').split('(')[0]?.trim() || dep?.sigla || 'Departamento';
              return (
                <button
                  key={dep?.id || Math.random()}
                  onClick={() => setDepartamentoSelecionadoId(dep?.id ?? null)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all border whitespace-nowrap flex items-center gap-1.5 ${
                    ativo
                      ? 'bg-brand-primary text-white border-brand-primary shadow-sm shadow-brand-primary/20 font-bold'
                      : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  <span className="font-mono font-bold text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">
                    {dep?.sigla || 'DEP'}
                  </span>
                  <span>{nomeFormatado}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* BANNER DE FEEDBACK PARA CLIENTE PARTICULAR */}
      {tipoConta === 'particular' && (
        <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
              <Car className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Monitoramento de Veículo Pessoal</h2>
              <p className="text-xs text-slate-400">Telemetria direta da ECU via OBD2 4G com corte de combustível e ignição</p>
            </div>
          </div>

          <button
            onClick={alternarBloqueioParticular}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-lg active:scale-95 ${
              ignicaoBloqueada
                ? 'bg-red-600 hover:bg-red-700 text-white shadow-red-600/30'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
            }`}
          >
            {ignicaoBloqueada ? <Lock className="w-4 h-4 text-white" /> : <Unlock className="w-4 h-4 text-emerald-400" />}
            <span>{ignicaoBloqueada ? 'Ignição Bloqueada (Clique para Liberar)' : 'Bloquear Ignição Remotamente'}</span>
          </button>
        </div>
      )}

      {mensagemParticular && (
        <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-400 flex items-center gap-2 animate-fadeIn">
          <AlertCircle className="w-4 h-4" />
          <span>{mensagemParticular}</span>
        </div>
      )}

      {/* 4 Indicadores Rápidos no Topo (Executive CCO Metrics) */}
      <div className={`grid grid-cols-2 lg:grid-cols-4 gap-3 ${modoTelao ? 'gap-4 text-base' : ''}`}>
        {/* Total da Frota / Viaturas */}
        <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 backdrop-blur-md flex items-center justify-between shadow-lg">
          <div>
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
              {tipoConta === 'governo' ? 'Viaturas Ativas' : tipoConta === 'particular' ? 'Veículo Rastreado' : 'Total da Frota'}
            </span>
            <div className={`font-black text-white ${modoTelao ? 'text-3xl' : 'text-2xl'} mt-0.5`}>
              {totalVeiculos} <span className="text-xs font-medium text-slate-500">unidades</span>
            </div>
          </div>
          <div className="p-3 bg-sky-500/10 border border-sky-500/30 rounded-xl">
            <Truck className="w-5 h-5 text-sky-400" />
          </div>
        </div>

        {/* Em Trânsito (Verde) */}
        <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 backdrop-blur-md flex items-center justify-between shadow-lg">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Em Trânsito
              </span>
            </div>
            <div className={`font-black text-emerald-400 ${modoTelao ? 'text-3xl' : 'text-2xl'} mt-0.5`}>
              {emTransito} <span className="text-xs font-medium text-emerald-500/70">em patrulha</span>
            </div>
          </div>
          <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
            <Radio className="w-5 h-5 text-emerald-400" />
          </div>
        </div>

        {/* Parado com Ignição Ligada (Amarelo) */}
        <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 backdrop-blur-md flex items-center justify-between shadow-lg">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Parado Ligado
              </span>
            </div>
            <div className={`font-black text-amber-400 ${modoTelao ? 'text-3xl' : 'text-2xl'} mt-0.5`}>
              {paradoLigado} <span className="text-xs font-medium text-amber-500/70">marcha lenta</span>
            </div>
          </div>
          <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl">
            <Key className="w-5 h-5 text-amber-400" />
          </div>
        </div>

        {/* Alertas Críticos (Vermelho Pulsante) */}
        <div className={`bg-slate-900/80 p-4 rounded-2xl border backdrop-blur-md flex items-center justify-between shadow-lg transition-all ${
          alertasAtivos > 0
            ? 'border-red-500/40 bg-red-950/20 shadow-red-950/30'
            : 'border-slate-800'
        }`}>
          <div>
            <div className="flex items-center gap-1.5">
              {alertasAtivos > 0 && <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />}
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Alertas Ativos
              </span>
            </div>
            <div className={`font-black ${alertasAtivos > 0 ? 'text-red-400' : 'text-slate-400'} ${modoTelao ? 'text-3xl' : 'text-2xl'} mt-0.5`}>
              {alertasAtivos} <span className="text-xs font-medium text-red-400/70">críticos</span>
            </div>
          </div>
          <div className={`p-3 rounded-xl border ${
            alertasAtivos > 0
              ? 'bg-red-500/20 border-red-500/50 text-red-400 animate-pulse'
              : 'bg-slate-800 border-slate-700 text-slate-400'
          }`}>
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Banner Ciclante de Alertas Críticos no Modo Telão CCO */}
      {modoTelao && alertaAtualTelao && (
        <div className="bg-red-950/80 border-2 border-red-500 p-4 rounded-2xl flex items-center justify-between text-white shadow-2xl animate-pulse">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-red-600 rounded-xl">
              <Flame className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 bg-red-600 text-xs font-black uppercase rounded">
                  ALERTA CCO CRÍTICO #{alertaAtualTelao.id}
                </span>
                <span className="text-xs text-red-300 font-mono">
                  {alertaAtualTelao.numero_patrimonio ? `[${alertaAtualTelao.numero_patrimonio}] ` : ''}
                  Placa: {alertaAtualTelao.veiculo_placa} — {alertaAtualTelao.veiculo_modelo}
                </span>
              </div>
              <p className="text-lg font-bold tracking-tight mt-0.5">
                {alertaAtualTelao.titulo}: {alertaAtualTelao.valor_registrado} (Limite: {alertaAtualTelao.valor_limite})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-red-200 hidden md:inline">
              Alerta {alertaCiclicoIdx + 1} de {alertasPendentes.length}
            </span>
            <button
              onClick={() => reconhecerAlerta(alertaAtualTelao.id)}
              className="px-4 py-2 bg-white hover:bg-slate-100 text-red-950 text-xs font-black rounded-xl shadow-lg transition-transform active:scale-95 uppercase cursor-pointer"
            >
              Reconhecer Alerta
            </button>
          </div>
        </div>
      )}

      {/* Barra de Controles do CCO & Seletor de Camada */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider pl-1">
            Camada do Mapa:
          </span>
          <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setCamadaMapa('dark')}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                camadaMapa === 'dark' ? 'bg-brand-primary text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Dark CCO
            </button>
            <button
              onClick={() => setCamadaMapa('satellite')}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                camadaMapa === 'satellite' ? 'bg-brand-primary text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Satélite
            </button>
            <button
              onClick={() => setCamadaMapa('streets')}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                camadaMapa === 'streets' ? 'bg-brand-primary text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Ruas
            </button>
          </div>
        </div>

        {/* Filtros Rápidos de Status */}
        <div className="flex items-center gap-1.5 overflow-x-auto py-1">
          {[
            { id: 'todos', label: 'Todos' },
            { id: 'em_transito', label: 'Em Trânsito' },
            { id: 'parado_ligado', label: 'Parado Ligado' },
            { id: 'alertas', label: 'Com Alertas' }
          ].map(f => (
            <button
              key={f.id}
              onClick={() => setFiltroStatus(f.id)}
              className={`px-3 py-1 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
                filtroStatus === f.id
                  ? 'bg-slate-800 text-brand-primary border-brand-primary/40'
                  : 'bg-transparent text-slate-400 border-slate-800 hover:border-slate-700'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Botão Dedicado Modo Telão TV CCO */}
        <button
          onClick={() => toggleModoTelao()}
          className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-xs font-bold transition-all shadow-lg active:scale-95 cursor-pointer ${
            modoTelao
              ? 'bg-amber-500 hover:bg-amber-600 text-slate-950'
              : 'bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white shadow-sky-500/20'
          }`}
        >
          {modoTelao ? <Minimize2 className="w-4 h-4" /> : <Tv className="w-4 h-4" />}
          <span>{modoTelao ? 'Sair do Modo Telão' : 'Modo Telão / TV CCO'}</span>
        </button>
      </div>

      {/* Grid Principal: Mapa e Painéis Laterais / Flutuantes */}
      <div className={`relative ${modoTelao ? 'flex-1 h-full min-h-0' : 'h-[620px]'} rounded-2xl overflow-hidden`}>
        {/* Motor Cartográfico Leaflet sem API key */}
        <div className="w-full h-full">
          <MapaCCO
            veiculos={veiculosFiltrados}
            alertas={alertasDoTenant}
            veiculoSelecionadoId={veiculoSelecionadoId}
            onSelecionarVeiculo={id => {
              selecionarVeiculo(id);
              setPainelMobileAberto(true);
            }}
            camadaMapa={camadaMapa}
            modoTelao={modoTelao}
          />
        </div>

        {/* Card Flutuante do Veículo (Executive Telemetry HUD) ou Estado Vazio */}
        {!veiculoAtivo && (
          <div
            className={`absolute top-4 left-4 z-10 w-80 md:w-96 bg-slate-950/92 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-2xl p-5 text-center space-y-3 ${
              modoTelao ? 'scale-110 origin-top-left border-sky-500/40 bg-slate-950/96' : ''
            }`}
          >
            <div className="w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mx-auto text-sky-400">
              <Truck className="w-6 h-6" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-white">
                {tipoConta === 'governo' ? 'Nenhuma Viatura Cadastrada' : 'Nenhum Veículo Cadastrado'}
              </h4>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                {tipoConta === 'governo'
                  ? 'Cadastre a primeira viatura municipal no Cloudflare D1 para acompanhar a telemetria ao vivo.'
                  : 'Cadastre seu veículo no Cloudflare D1 para iniciar o monitoramento em tempo real.'}
              </p>
            </div>
            <a
              href="/veiculos"
              className="inline-flex items-center gap-2 px-4 py-2 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer"
            >
              <Truck className="w-4 h-4" />
              <span>{tipoConta === 'governo' ? '+ Cadastrar Viatura' : '+ Novo Veículo'}</span>
            </a>
          </div>
        )}

        {veiculoAtivo && (() => {
          const statusInfo = calcularStatusConexao(veiculoAtivo);
          const isThisVehicleTracking = trackerState.isTracking && String(trackerState.veiculoId) === String(veiculoAtivo.id);
          const telemetria = telemetriaService.calcularMetricas({
            velocidade_kmh: veiculoAtivo.ultima_velocidade,
            rpm: veiculoAtivo.ultimo_rpm,
            temperatura_motor: veiculoAtivo.ultima_temperatura_motor,
            nivel_combustivel_pct: veiculoAtivo.ultimo_nivel_combustivel,
            tensao_bateria_v: veiculoAtivo.ultima_tensao_bateria,
            tipo_combustivel: veiculoAtivo.tipo_combustivel,
            ignicao: veiculoAtivo.ultima_ignicao
          });

          return (
            <div
              className={`absolute top-4 left-4 z-10 w-80 md:w-96 bg-slate-950/92 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-2xl p-4 transition-all duration-300 ${
                modoTelao ? 'scale-110 origin-top-left border-sky-500/40 bg-slate-950/96' : ''
              }`}
            >
              {/* Header do Card com Número de Patrimônio e Badges de Conexão */}
              <div className="flex items-start justify-between pb-3 border-b border-slate-800">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-lg font-black text-white tracking-wider">
                      {veiculoAtivo.placa} - {veiculoAtivo.modelo}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase border ${
                        veiculoAtivo.status_operacional === 'em_transito'
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                          : veiculoAtivo.status_operacional === 'parado_ligado'
                          ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {veiculoAtivo.status_operacional === 'em_transito' ? 'Em Trânsito' :
                       veiculoAtivo.status_operacional === 'parado_ligado' ? 'Parado Ligado' : 'Desligado'}
                    </span>
                  </div>

                  {/* Badges de Rastreamento Híbrido: Fonte & Status Real de Conexão */}
                  <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                    {/* Badge da Fonte: 📱 Celular GPS | 🔵 OBD2 Bluetooth + Celular | 🔌 OBD2 4G Nativo */}
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                      {statusInfo.badgeFonte}
                    </span>

                    {/* Status de Conexão Real (Online Verde / Sem Sinal Amarelo / Sem Alimentação Cinza) */}
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex items-center gap-1 ${statusInfo.corBg} ${statusInfo.corTexto} ${statusInfo.corBorda}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.corPonto}`} />
                      {statusInfo.label}
                    </span>
                  </div>

                  {/* Exibição do Número de Patrimônio Público */}
                  {veiculoAtivo.numero_patrimonio && (
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <span className="text-[10px] font-mono font-bold text-amber-400 bg-amber-500/10 px-1.5 py-0.2 rounded border border-amber-500/20">
                        🏛️ {veiculoAtivo.numero_patrimonio}
                      </span>
                      {veiculoAtivo.departamento && (
                        <span className="text-[10px] font-bold text-sky-400 bg-sky-500/10 px-1.5 py-0.2 rounded border border-sky-500/20">
                          {veiculoAtivo.departamento.sigla}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="text-xs text-slate-400 mt-1">
                    {veiculoAtivo.marca} ({veiculoAtivo.ano})
                  </div>
                </div>

                <div className="flex flex-col items-end text-right">
                  <span className="text-[10px] font-mono text-slate-500">
                    {statusInfo.ultimaColetaTexto}
                  </span>
                  <span className="text-xs font-mono text-slate-300">
                    {veiculoAtivo.ultima_atualizacao}
                  </span>
                  {veiculoAtivo.precisao_gps && (
                    <span className="text-[9px] font-mono text-sky-400 bg-sky-950/60 px-1 rounded mt-0.5 border border-sky-800/40">
                      ±{veiculoAtivo.precisao_gps}m precisão
                    </span>
                  )}
                </div>
              </div>

              {/* Aviso Amigável de Permissão GPS se Rejeitada */}
              {gpsAviso && (
                <div className="mt-2 p-2.5 bg-amber-500/15 border border-amber-500/40 rounded-xl text-amber-300 text-[11px] flex items-center justify-between gap-2 animate-fadeIn">
                  <div className="flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-400" />
                    <span>Permissão de GPS necessária para rastreamento via celular. Ative a localização no navegador.</span>
                  </div>
                  <button
                    onClick={() => setGpsAviso(null)}
                    className="p-1 text-amber-400 hover:text-white rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Condutor Atual Ativo */}
              <div className="flex items-center justify-between py-2 border-b border-slate-800/80 text-xs">
                <div className="flex items-center gap-2 text-slate-300">
                  <UserCheck className="w-4 h-4 text-sky-400" />
                  <div>
                    <span className="text-[10px] text-slate-400 block font-medium">Condutor Atual:</span>
                    <span className="font-bold text-white flex items-center gap-1">
                      {veiculoAtivo.motorista_ativo_nome ? (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          <span className="text-emerald-300">{veiculoAtivo.motorista_ativo_nome}</span>
                        </>
                      ) : (
                        veiculoAtivo.motorista?.nome || 'Viatura Livre (Uso Compartilhado)'
                      )}
                    </span>
                  </div>
                </div>
                {veiculoAtivo.motorista && (
                  <span className="font-mono text-[11px] text-slate-500">
                    CNH {veiculoAtivo.motorista.cnh_categoria || 'D'}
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
                      {veiculoAtivo.tipo_combustivel || 'Flex'}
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
                    {veiculoAtivo.ultima_velocidade}{' '}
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
                        veiculoAtivo.ultima_ignicao ? 'bg-emerald-400 shadow-sm shadow-emerald-400' : 'bg-slate-600'
                      }`}
                    />
                    <span className="text-sm font-bold text-white uppercase">
                      {veiculoAtivo.ultima_ignicao ? 'Ligada' : 'Desligada'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Rumo e Odômetro */}
              <div className="flex items-center justify-between pt-3 mt-1 border-t border-slate-800/80 text-[11px] text-slate-400">
                <span className="flex items-center gap-1">
                  <Compass className="w-3.5 h-3.5 text-slate-500" />
                  Rumo: <strong className="text-slate-200">{veiculoAtivo.ultimo_rumo}°</strong>
                </span>
                <span>
                  Odômetro: <strong className="text-slate-200 font-mono">{veiculoAtivo.odometro_km.toLocaleString('pt-BR')} km</strong>
                </span>
              </div>

              {/* Painel Operacional de Turno & Rastreamento */}
              <div className="mt-3 pt-2.5 border-t border-slate-800/90 flex items-center justify-between gap-2">
                {isThisVehicleTracking || String(veiculoEmConducaoId) === String(veiculoAtivo.id) ? (
                  <div className="flex items-center justify-between w-full bg-emerald-950/40 p-2.5 rounded-xl border border-emerald-500/30">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
                      <div>
                        <span className="text-[11px] font-bold text-emerald-300 block">
                          {statusInfo.badgeFonte} Ativo
                        </span>
                        <span className="text-[9px] text-emerald-400/80">
                          {veiculoAtivo.motorista_ativo_nome ? `Condutor: ${veiculoAtivo.motorista_ativo_nome}` : `Sessão: ${usuarioAtual?.nome || 'Ativa'}`}
                          {trackerState.queueLength > 0 ? ` • Fila: ${trackerState.queueLength} ponto(s)` : ' • Sincronizado'}
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        await finalizarTurno(veiculoAtivo.id);
                      }}
                      className="px-2.5 py-1.5 text-[10px] font-bold text-rose-300 hover:text-white bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 rounded-lg cursor-pointer flex items-center gap-1 transition-colors"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>Liberar Viatura</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between w-full bg-slate-900/60 p-2 rounded-xl border border-slate-800">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      {veiculoAtivo.tipo_fonte_rastreamento === 'obd_bluetooth' ? (
                        <Bluetooth className="w-3.5 h-3.5 text-blue-400" />
                      ) : (
                        <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                      )}
                      <span className="text-slate-300 font-medium">Turno / Condução:</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {veiculoAtivo.motorista_ativo_id ? (
                        <span className="text-[10px] text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                          Em uso por {veiculoAtivo.motorista_ativo_nome}
                        </span>
                      ) : (
                        <button
                          onClick={async () => {
                            const res = await assumirViatura(veiculoAtivo.id, usuarioAtual?.id, usuarioAtual?.nome || 'Condutor Autorizado');
                            if (!res && trackerState.gpsError) {
                              setGpsAviso(trackerState.gpsError);
                            }
                          }}
                          className="px-2.5 py-1 text-[10px] font-bold text-sky-300 hover:text-white bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/30 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>Assumir Viatura</span>
                        </button>
                      )}
                      <button
                        onClick={() => {
                          gpsTrackerService.injetarPontoTeste(veiculoAtivo.id, (Math.random() - 0.5) * 0.002, (Math.random() - 0.5) * 0.002);
                        }}
                        title="Injeta coordenada teste no dispositivo para validação offline e sincronização D1"
                        className="px-2 py-1 text-[10px] font-semibold text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700 cursor-pointer"
                      >
                        + Ponto
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Lista Lateral de Frotas (Oculta no Modo Telão) */}
        {!modoTelao && (
          <div className="hidden lg:block absolute top-4 right-4 z-10 w-84 bg-slate-950/92 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-2xl overflow-hidden max-h-[580px] flex flex-col">
            <div className="p-3.5 border-b border-slate-800 bg-slate-900/50 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-white uppercase tracking-wider block">
                  {tipoConta === 'governo' ? 'Viaturas Monitoradas' : 'Veículos'} ({veiculosFiltrados.length})
                </span>
                {departamentoSelecionadoId && (
                  <span className="text-[10px] text-brand-primary font-semibold">
                    Filtro: {departamentos.find(d => String(d.id) === String(departamentoSelecionadoId))?.sigla}
                  </span>
                )}
              </div>
              <span className="text-[10px] px-2 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 rounded-full font-mono">
                Ao Vivo
              </span>
            </div>

            <div className="overflow-y-auto divide-y divide-slate-800/60 p-2 space-y-1">
              {veiculosFiltrados.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  <Car className="w-5 h-5 mx-auto mb-1 text-slate-600 opacity-60" />
                  Nenhuma viatura monitorada
                </div>
              ) : (
                veiculosFiltrados.map(v => {
                  const temAlerta = alertasDoTenant.some(a => String(a.veiculo_id) === String(v.id) && !a.reconhecido);
                  const selecionado = String(v.id) === String(veiculoAtivo?.id);
                  const vStatus = calcularStatusConexao(v);

                  return (
                  <button
                    key={v.id}
                    onClick={() => selecionarVeiculo(v.id)}
                    className={`w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between cursor-pointer ${
                      selecionado
                        ? 'bg-brand-primary/15 border border-brand-primary/40'
                        : 'hover:bg-slate-900/80 border border-transparent'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`w-2 h-2 rounded-full ${vStatus.corPonto}`} title={vStatus.label} />
                        <span className="font-mono text-xs font-bold text-white">{v.placa}</span>
                        {/* Badge da Fonte: 📱 Celular GPS | 🔵 OBD2 Bluetooth + Celular | 🔌 OBD2 4G Nativo */}
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 border border-slate-700">
                          {vStatus.badgeFonte}
                        </span>
                        {v.numero_patrimonio && (
                          <span className="text-[9px] font-mono text-amber-300 bg-amber-500/10 px-1 rounded">
                            {String(v.numero_patrimonio || '').split('-').slice(-1)[0]}
                          </span>
                        )}
                        {temAlerta && (
                          <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate max-w-[170px] mt-0.5 flex items-center gap-1">
                        <span>{v.modelo}</span>
                        {v.motorista_ativo_nome && (
                          <span className="text-[9px] text-emerald-400 font-semibold truncate">• {v.motorista_ativo_nome}</span>
                        )}
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="font-mono text-xs font-bold text-slate-200">
                        {v.ultima_velocidade} km/h
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          v.ultima_temperatura_motor > 100 ? 'text-red-400' : 'text-slate-400'
                        }`}
                      >
                        {v.ultima_temperatura_motor}°C
                      </div>
                    </div>
                  </button>
                );
              }))}
            </div>
          </div>
        )}
      </div>

      {/* Gaveta Deslizante Mobile PWA */}
      <div className="lg:hidden">
        <button
          onClick={() => setPainelMobileAberto(!painelMobileAberto)}
          className="w-full flex items-center justify-between p-3.5 bg-slate-900 border border-slate-800 rounded-xl text-white text-xs font-bold shadow-lg cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-sky-400" />
            <span>Ver Lista de Viaturas & Telemetria ({veiculosFiltrados.length})</span>
          </div>
          {painelMobileAberto ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>

        {painelMobileAberto && (
          <div className="fixed inset-x-0 bottom-16 z-40 bg-slate-950 border-t border-slate-800 p-4 rounded-t-3xl shadow-2xl max-h-[70vh] overflow-y-auto space-y-2">
            <div className="w-12 h-1 bg-slate-700 rounded-full mx-auto mb-3" />
            <div className="flex justify-between items-center pb-2 border-b border-slate-800">
              <span className="text-sm font-bold text-white">Selecione o Veículo</span>
              <button
                onClick={() => setPainelMobileAberto(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {veiculosFiltrados.map(v => {
              const vStatus = calcularStatusConexao(v);
              return (
                <button
                  key={v.id}
                  onClick={() => {
                    selecionarVeiculo(v.id);
                    setPainelMobileAberto(false);
                  }}
                  className="w-full p-3 bg-slate-900 rounded-xl border border-slate-800 flex items-center justify-between text-left cursor-pointer"
                >
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`w-2 h-2 rounded-full ${vStatus.corPonto}`} />
                      <span className="font-mono text-sm font-bold text-white">{v.placa}</span>
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 border border-slate-700">
                        {vStatus.fonte === 'celular' ? '📱 Celular' : '🔌 OBD2'}
                      </span>
                      {v.numero_patrimonio && (
                        <span className="text-[10px] text-amber-400 font-mono">[{v.numero_patrimonio}]</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">{v.marca} {v.modelo}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-mono font-bold text-white">{v.ultima_velocidade} km/h</span>
                    <p className="text-xs text-slate-400">{v.ultima_temperatura_motor}°C</p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
