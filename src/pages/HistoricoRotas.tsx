import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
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
  Calendar,
  Clock,
  Navigation,
  RefreshCw,
  Flag,
  Radio,
  Trash2,
  AlertTriangle,
  X,
  ShieldAlert
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { HistoricoPosicao } from '../types';
import { d1Api } from '../services/d1Api';
import { calcularDistanciaMetros } from '../services/gpsTrackerService';

export const HistoricoRotas: React.FC = () => {
  const { veiculos, tenantAtual, tenantAtivoId, usuarioAtual } = useStore();
  const targetTid = tenantAtual?.id || tenantAtivoId;
  const isSuperAdmin = Boolean(
    usuarioAtual?.is_superadmin === 1 ||
    usuarioAtual?.is_superadmin === true ||
    usuarioAtual?.perfil === 'superadmin' ||
    usuarioAtual?.perfil_id === 'perfil-master-01' ||
    usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com'
  );

  const veiculosDoTenant = (veiculos || []).filter(v => {
    if (!v) return false;
    if (targetTid && v.tenant_id) {
      return String(v.tenant_id) === String(targetTid);
    }
    return true;
  });

  const [veiculoId, setVeiculoId] = useState<string>('');
  const [filtroPeriodo, setFiltroPeriodo] = useState<'hoje' | 'todos'>('hoje');
  const [historico, setHistorico] = useState<HistoricoPosicao[]>([]);
  const [carregando, setCarregando] = useState<boolean>(false);
  const [pontoIdx, setPontoIdx] = useState<number>(0);
  const [reproduzindo, setReproduzindo] = useState<boolean>(false);
  const [velocidadePlayback, setVelocidadePlayback] = useState<number>(1);

  // Estados de Limpeza de Histórico (Exclusivo Superadmin)
  const [modalLimparAberto, setModalLimparAberto] = useState<boolean>(false);
  const [escopoLimpeza, setEscopoLimpeza] = useState<'apenas_viatura' | 'todas_viaturas'>('apenas_viatura');
  const [limpandoHistorico, setLimpandoHistorico] = useState<boolean>(false);
  const [sucessoMsg, setSucessoMsg] = useState<string | null>(null);

  // Referências para o mapa Leaflet
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const activeMarkerRef = useRef<L.Marker | null>(null);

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

  // Função para carregar pontos de telemetria do D1
  const carregarHistorico = async (idParaCarregar?: string) => {
    const vid = idParaCarregar || veiculoId;
    if (!vid) {
      setHistorico([]);
      return;
    }

    setCarregando(true);
    setReproduzindo(false);

    try {
      // Busca os pontos cronológicos direto da tabela historico_posicoes no D1
      const pontos = await d1Api.getHistorico(vid, targetTid, filtroPeriodo);
      
      // Filtra apenas pontos com coordenadas válidas
      const pontosValidos = (pontos || []).filter(p => {
        const lat = Number(p.latitude);
        const lng = Number(p.longitude);
        return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
      });

      setHistorico(pontosValidos);
      setPontoIdx(0);
    } catch (err) {
      console.error('[HistoricoRotas] Erro ao buscar pontos de telemetria no D1:', err);
      setHistorico([]);
    } finally {
      setCarregando(false);
    }
  };

  // Carrega histórico quando o veículo ou período selecionado muda
  useEffect(() => {
    if (veiculoId) {
      carregarHistorico(veiculoId);
    }
  }, [veiculoId, filtroPeriodo]);

  // Inicializa mapa Leaflet na montagem
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [-15.5492, -55.1654], // Ponto de partida padrão MT
      zoom: 14,
      zoomControl: true,
      attributionControl: true
    });

    mapInstanceRef.current = map;

    // Camada Dark CCO
    tileLayerRef.current = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
      className: 'map-tiles-dark-cco'
    }).addTo(map);

    routeLayerGroupRef.current = L.layerGroup().addTo(map);

    setTimeout(() => {
      map.invalidateSize();
    }, 250);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Renderiza a rota e os marcadores de Início e Fim sempre que o histórico for atualizado
  useEffect(() => {
    const map = mapInstanceRef.current;
    const routeLayerGroup = routeLayerGroupRef.current;
    if (!map || !routeLayerGroup) return;

    // Limpa desenhos e marcadores anteriores
    routeLayerGroup.clearLayers();
    activeMarkerRef.current = null;

    if (historico.length === 0) return;

    const coords: [number, number][] = historico.map(p => [Number(p.latitude), Number(p.longitude)]);

    // 1. Trace a linha da rota no mapa usando L.polyline(coords, { color: '#0284c7', weight: 5 })
    const polyline = L.polyline(coords, {
      color: '#0284c7',
      weight: 5,
      opacity: 0.95,
      lineCap: 'round',
      lineJoin: 'round'
    });
    polyline.addTo(routeLayerGroup);

    // 2. Marcador verde de Início / Partida no primeiro ponto (coords[0])
    const primeiroPonto = historico[0];
    const iconInicio = L.divIcon({
      className: 'marker-inicio-partida',
      html: `
        <div style="
          background: #10b981;
          color: #ffffff;
          width: 32px;
          height: 32px;
          border-radius: 9999px;
          border: 3px solid #ffffff;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 800;
          font-size: 12px;
          box-shadow: 0 4px 10px rgba(0,0,0,0.6);
        ">
          A
        </div>
      `,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
      popupAnchor: [0, -18]
    });

    const markerInicio = L.marker([Number(primeiroPonto.latitude), Number(primeiroPonto.longitude)], {
      icon: iconInicio,
      title: 'Início / Partida'
    });
    markerInicio.bindPopup(`
      <div style="font-family: sans-serif; font-size: 12px; color: #0f172a; padding: 2px;">
        <strong style="color: #059669; font-size: 13px;">🟢 Início / Partida</strong><br/>
        <b>Data/Hora:</b> ${primeiroPonto.data_hora_gps || primeiroPonto.data_hora || 'N/D'}<br/>
        <b>Velocidade:</b> ${primeiroPonto.velocidade || 0} km/h
      </div>
    `);
    markerInicio.addTo(routeLayerGroup);

    // 3. Marcador vermelho de Fim / Destino no último ponto (coords[coords.length - 1])
    if (historico.length > 1) {
      const ultimoPonto = historico[historico.length - 1];
      const iconFim = L.divIcon({
        className: 'marker-fim-destino',
        html: `
          <div style="
            background: #ef4444;
            color: #ffffff;
            width: 32px;
            height: 32px;
            border-radius: 9999px;
            border: 3px solid #ffffff;
            display: flex;
            align-items: center;
            justify-content: center;
            font-weight: 800;
            font-size: 12px;
            box-shadow: 0 4px 10px rgba(0,0,0,0.6);
          ">
            B
          </div>
        `,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
        popupAnchor: [0, -18]
      });

      const markerFim = L.marker([Number(ultimoPonto.latitude), Number(ultimoPonto.longitude)], {
        icon: iconFim,
        title: 'Fim / Destino'
      });
      markerFim.bindPopup(`
        <div style="font-family: sans-serif; font-size: 12px; color: #0f172a; padding: 2px;">
          <strong style="color: #dc2626; font-size: 13px;">🔴 Fim / Destino</strong><br/>
          <b>Data/Hora:</b> ${ultimoPonto.data_hora_gps || ultimoPonto.data_hora || 'N/D'}<br/>
          <b>Velocidade:</b> ${ultimoPonto.velocidade || 0} km/h
        </div>
      `);
      markerFim.addTo(routeLayerGroup);
    }

    // 4. Marcador interativo do Veículo em Reprodução
    const pAtual = historico[0];
    const iconAtual = L.divIcon({
      className: 'marker-posicao-atual',
      html: `
        <div style="
          position: relative;
          width: 28px;
          height: 28px;
          background: #0284c7;
          border: 2.5px solid #38bdf8;
          border-radius: 9999px;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 0 14px rgba(56, 189, 248, 0.8);
        ">
          <div style="width: 8px; height: 8px; background: white; border-radius: 9999px;"></div>
        </div>
      `,
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });

    activeMarkerRef.current = L.marker([Number(pAtual.latitude), Number(pAtual.longitude)], {
      icon: iconAtual,
      zIndexOffset: 1000
    }).addTo(routeLayerGroup);

    // Ajusta o enquadramento do mapa aos pontos retornados
    const bounds = L.latLngBounds(coords);
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });

    setTimeout(() => {
      map.invalidateSize();
    }, 200);
  }, [historico]);

  // Atualiza a posição do marcador ativo conforme o slider/player percorre o histórico
  useEffect(() => {
    if (!activeMarkerRef.current || !historico[pontoIdx]) return;
    const pt = historico[pontoIdx];
    activeMarkerRef.current.setLatLng([Number(pt.latitude), Number(pt.longitude)]);
  }, [pontoIdx, historico]);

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
      }, 1500 / velocidadePlayback);
    }
    return () => clearInterval(timer);
  }, [reproduzindo, velocidadePlayback, historico.length]);

  // Cálculos do Resumo da Viagem (Distância Total, Velocidade Máxima e Duração do Turno)
  const calcularResumo = () => {
    if (historico.length === 0) {
      return {
        distanciaKm: 0,
        velocidadeMaxima: 0,
        duracaoTurno: '0 min'
      };
    }

    // 1. Distância Total Percorrida (km) via Haversine
    let distMetros = 0;
    for (let i = 0; i < historico.length - 1; i++) {
      distMetros += calcularDistanciaMetros(
        Number(historico[i].latitude),
        Number(historico[i].longitude),
        Number(historico[i + 1].latitude),
        Number(historico[i + 1].longitude)
      );
    }
    const distanciaKm = +(distMetros / 1000).toFixed(2);

    // 2. Velocidade Máxima (km/h)
    const velocidadeMaxima = Math.round(
      historico.reduce((max, p) => Math.max(max, Number(p.velocidade) || 0), 0)
    );

    // 3. Duração do Turno
    let duracaoTurno = '1 min';
    if (historico.length > 1) {
      const primeiro = historico[0];
      const ultimo = historico[historico.length - 1];
      const t1 = new Date(primeiro.data_hora_gps || primeiro.data_hora).getTime();
      const t2 = new Date(ultimo.data_hora_gps || ultimo.data_hora).getTime();

      if (!isNaN(t1) && !isNaN(t2) && t2 >= t1) {
        const diffMs = t2 - t1;
        const diffMin = Math.round(diffMs / 60000);
        const horas = Math.floor(diffMin / 60);
        const mins = diffMin % 60;
        duracaoTurno = horas > 0 ? `${horas}h ${mins}min` : `${Math.max(1, mins)} min`;
      }
    }

    return { distanciaKm, velocidadeMaxima, duracaoTurno };
  };

  const { distanciaKm, velocidadeMaxima, duracaoTurno } = calcularResumo();
  const pontoAtual = historico[pontoIdx] || null;
  const veiculoAtual = veiculosDoTenant.find(v => String(v.id) === String(veiculoId));

  const executarLimpeza = async () => {
    if (!targetTid) return;
    try {
      setLimpandoHistorico(true);
      await d1Api.limparHistoricoPosicoes({
        veiculoId: escopoLimpeza === 'apenas_viatura' ? veiculoId : undefined,
        tenantId: targetTid,
        escopo: escopoLimpeza
      });
      setSucessoMsg(
        escopoLimpeza === 'apenas_viatura'
          ? `Histórico de rotas da viatura ${veiculoAtual?.placa || ''} limpo com sucesso no Cloudflare D1!`
          : 'Histórico de rotas de TODAS as viaturas da entidade zerado com sucesso no Cloudflare D1!'
      );
      setModalLimparAberto(false);
      await carregarHistorico();
      setTimeout(() => setSucessoMsg(null), 5000);
    } catch (err: any) {
      alert(`Falha ao limpar histórico: ${err?.message || err}`);
    } finally {
      setLimpandoHistorico(false);
    }
  };

  if (veiculosDoTenant.length === 0) {
    return (
      <div className="space-y-6 pb-12 animate-fadeIn">
        <div className="flex items-center gap-3 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
          <div className="p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-xl">
            <History className="w-6 h-6 text-sky-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              Histórico de Trajetos & Telemetria
            </h1>
            <p className="text-sm text-slate-400">
              Reprodução cronológica de rotas, telemetria de velocidade e ignição registradas no Cloudflare D1
            </p>
          </div>
        </div>

        <div className="bg-slate-900/50 border border-slate-800 rounded-3xl p-12 text-center max-w-lg mx-auto space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center mx-auto">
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
      {/* Header com Filtros de Veículo e Período */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-xl">
            <History className="w-6 h-6 text-sky-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              Histórico de Trajetos & Telemetria
            </h1>
            <p className="text-sm text-slate-400">
              Consulta de trajetos persistidos no D1, telemetria de velocidade e linha de rota no mapa
            </p>
          </div>
        </div>

        {/* Controles de Filtro: Viatura & Período */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Seletor de Período (Hoje / Turno vs Todos) */}
          <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setFiltroPeriodo('hoje')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                filtroPeriodo === 'hoje'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Hoje / Turno
            </button>
            <button
              onClick={() => setFiltroPeriodo('todos')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                filtroPeriodo === 'todos'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Todos os Pontos
            </button>
          </div>

          {/* Seletor de Veículo */}
          <div className="flex items-center gap-2 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Viatura:
            </span>
            <select
              value={veiculoId}
              onChange={e => {
                setVeiculoId(e.target.value);
                setPontoIdx(0);
                setReproduzindo(false);
              }}
              className="bg-slate-900 text-white text-xs font-mono font-bold px-2 py-1 rounded-lg border border-slate-700 focus:outline-none cursor-pointer"
            >
              {veiculosDoTenant.map(v => (
                <option key={v.id} value={v.id}>
                  {v.placa} — {v.modelo}
                </option>
              ))}
            </select>
          </div>

          {/* Botão de Atualizar */}
          <button
            onClick={() => carregarHistorico()}
            disabled={carregando}
            className="p-2 bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-300 hover:text-white rounded-xl border border-slate-700 transition-all cursor-pointer"
            title="Atualizar dados do Cloudflare D1"
          >
            <RefreshCw className={`w-4 h-4 ${carregando ? 'animate-spin text-sky-400' : ''}`} />
          </button>

          {/* Botão Exclusivo Superadmin para Limpar/Zerar Histórico */}
          {isSuperAdmin && (
            <button
              onClick={() => setModalLimparAberto(true)}
              className="flex items-center gap-1.5 px-3 py-2 bg-red-600/15 hover:bg-red-600 text-red-400 hover:text-white rounded-xl border border-red-500/30 hover:border-red-500 text-xs font-bold transition-all shadow-md active:scale-95 cursor-pointer"
              title="Exclusivo Superadmin: Limpar ou zerar histórico de posições no Cloudflare D1"
            >
              <Trash2 className="w-4 h-4" />
              <span>Limpar Histórico</span>
            </button>
          )}
        </div>
      </div>

      {/* Banner de Feedback de Limpeza */}
      {sucessoMsg && (
        <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-xs text-emerald-400 flex items-center justify-between animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 flex-shrink-0" />
            <span className="font-semibold">{sucessoMsg}</span>
          </div>
          <button onClick={() => setSucessoMsg(null)} className="text-emerald-400 hover:text-white p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Resumo da Viagem (Cards de Destaque) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Distância Total */}
        <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Navigation className="w-4 h-4 text-sky-400" /> Distância Percorrida
            </span>
          </div>
          <div className="text-2xl font-black font-mono text-white">
            {distanciaKm} <span className="text-xs font-normal text-slate-400">km</span>
          </div>
        </div>

        {/* Velocidade Máxima */}
        <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Gauge className="w-4 h-4 text-amber-400" /> Velocidade Máxima
            </span>
          </div>
          <div className="text-2xl font-black font-mono text-amber-400">
            {velocidadeMaxima} <span className="text-xs font-normal text-slate-400">km/h</span>
          </div>
        </div>

        {/* Duração do Turno */}
        <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Clock className="w-4 h-4 text-emerald-400" /> Duração do Turno
            </span>
          </div>
          <div className="text-2xl font-black font-mono text-emerald-400">
            {duracaoTurno}
          </div>
        </div>

        {/* Total de Pontos */}
        <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Radio className="w-4 h-4 text-purple-400" /> Pontos no D1
            </span>
          </div>
          <div className="text-2xl font-black font-mono text-white">
            {historico.length} <span className="text-xs font-normal text-slate-400">registros</span>
          </div>
        </div>
      </div>

      {/* Container do Mapa Leaflet da Rota */}
      <div className="relative bg-slate-900/70 rounded-2xl border border-slate-800 overflow-hidden shadow-2xl">
        {/* Barra superior de informações da viatura e legenda */}
        <div className="absolute top-3 left-3 z-[1000] flex flex-wrap items-center gap-2 pointer-events-auto">
          <div className="bg-slate-950/90 backdrop-blur-md px-3 py-1.5 rounded-xl border border-slate-700/80 text-xs flex items-center gap-2 shadow-lg">
            <Truck className="w-4 h-4 text-sky-400" />
            <strong className="text-white font-mono">{veiculoAtual?.placa || 'Viatura'}</strong>
            <span className="text-slate-400 font-sans">• {veiculoAtual?.modelo}</span>
          </div>

          <div className="bg-slate-950/90 backdrop-blur-md px-3 py-1.5 rounded-xl border border-slate-700/80 text-xs flex items-center gap-3 shadow-lg">
            <div className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block"></span>
              <span className="text-slate-300 font-medium">A: Partida</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block"></span>
              <span className="text-slate-300 font-medium">B: Destino</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="w-4 h-1 bg-[#0284c7] rounded inline-block"></span>
              <span className="text-slate-300 font-medium">Trajeto D1</span>
            </div>
          </div>
        </div>

        {/* Viewport do Leaflet Map */}
        <div 
          ref={mapContainerRef} 
          className="w-full h-[460px] md:h-[520px] bg-[#0b0f17] z-0"
        />

        {/* Alerta de Carregamento Sobreposto */}
        {carregando && (
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm z-[1001] flex flex-col items-center justify-center space-y-3">
            <div className="w-10 h-10 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
            <span className="text-xs font-mono font-bold text-sky-400">Consultando telemetria no Cloudflare D1...</span>
          </div>
        )}

        {/* Aviso se nenhum ponto estiver gravado */}
        {!carregando && historico.length === 0 && (
          <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-sm z-[1001] flex flex-col items-center justify-center p-6 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-slate-800/80 border border-slate-700 text-slate-400 flex items-center justify-center">
              <MapPin className="w-7 h-7 text-sky-400" />
            </div>
            <div className="space-y-1 max-w-md">
              <h3 className="text-base font-bold text-white">Nenhum ponto de telemetria registrado</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                A viatura selecionada ainda não transmitiu coordenadas para este período. Ao iniciar o turno no PWA do condutor ou conectar o rastreador OBD2, os pontos serão persistidos no Cloudflare D1 e traçados automaticamente aqui.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={() => setFiltroPeriodo('todos')}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-xl shadow-lg transition-transform active:scale-95 cursor-pointer"
              >
                Ver Todos os Períodos
              </button>
              <button
                onClick={() => carregarHistorico()}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl border border-slate-700 transition-colors cursor-pointer"
              >
                Recarregar D1
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Controles de Reprodução / Player Temporal */}
      {historico.length > 0 && (
        <div className="bg-slate-900/70 p-5 rounded-2xl border border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setReproduzindo(!reproduzindo)}
                className="p-3 bg-sky-600 hover:bg-sky-500 text-white rounded-xl shadow-lg transition-transform active:scale-95 flex items-center justify-center cursor-pointer"
                title={reproduzindo ? 'Pausar' : 'Reproduzir trajeto'}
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
                      ? 'bg-sky-600 text-white border-sky-500'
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
            <div className="flex justify-between text-[11px] font-mono text-slate-400">
              <span>Início: {historico[0]?.data_hora_gps || historico[0]?.data_hora}</span>
              <span>Momento Atual: <strong className="text-sky-400">{pontoAtual?.data_hora_gps || pontoAtual?.data_hora}</strong></span>
              <span>Término: {historico[historico.length - 1]?.data_hora_gps || historico[historico.length - 1]?.data_hora}</span>
            </div>
          </div>
        </div>
      )}

      {/* Métricas do Ponto Instantâneo Selecionado */}
      {pontoAtual && historico.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
              <span className="flex items-center gap-1 font-semibold">
                <Gauge className="w-4 h-4 text-sky-400" /> Velocidade no Ponto
              </span>
            </div>
            <div className="text-2xl font-black font-mono text-white">
              {pontoAtual.velocidade} <span className="text-xs font-normal text-slate-400">km/h</span>
            </div>
          </div>

          <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
              <span className="flex items-center gap-1 font-semibold">
                <MapPin className="w-4 h-4 text-emerald-400" /> Coordenadas GPS
              </span>
            </div>
            <div className="text-xs font-bold font-mono text-emerald-400 truncate pt-1.5">
              {Number(pontoAtual.latitude).toFixed(5)}, {Number(pontoAtual.longitude).toFixed(5)}
            </div>
          </div>

          <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
              <span className="flex items-center gap-1 font-semibold">
                <Key className="w-4 h-4 text-amber-400" /> Ignição / Rumo
              </span>
            </div>
            <div className="text-2xl font-black font-mono text-amber-400">
              {pontoAtual.ignicao ? 'LIGADA' : 'DESLIGADA'} <span className="text-xs font-normal text-slate-400">({pontoAtual.rumo || 0}°)</span>
            </div>
          </div>

          <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
              <span className="flex items-center gap-1 font-semibold">
                <Clock className="w-4 h-4 text-purple-400" /> Horário Registrado
              </span>
            </div>
            <div className="text-sm font-bold font-mono text-white pt-1">
              {(pontoAtual.data_hora_gps || pontoAtual.data_hora || '').substring(11, 19) || 'N/D'}
            </div>
          </div>
        </div>
      )}

      {/* Modal Exclusivo de Superadmin: Limpar / Zerar Histórico de Rotas no D1 */}
      {modalLimparAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-slate-900 border border-red-500/30 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden animate-scaleUp">
            {/* Header */}
            <div className="p-5 border-b border-slate-800 bg-red-950/30 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-red-600/20 border border-red-500/40 rounded-xl text-red-400">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-white">Limpar Histórico de Rotas</h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-red-600 text-white tracking-wider">
                      SUPERADMIN
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">Gerenciamento administrativo do Cloudflare D1</p>
                </div>
              </div>
              <button
                onClick={() => setModalLimparAberto(false)}
                disabled={limpandoHistorico}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 space-y-5">
              <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex items-start gap-3 text-amber-300 text-xs leading-relaxed">
                <AlertTriangle className="w-5 h-5 flex-shrink-0 text-amber-400 mt-0.5" />
                <div>
                  <span className="font-bold block text-amber-200">Atenção: Ação Irreversível</span>
                  Os registros de telemetria e coordenadas de rota serão deletados permanentemente da tabela <code className="bg-slate-950 px-1 py-0.5 rounded font-mono text-amber-200">historico_posicoes</code> no banco de dados Cloudflare D1.
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block mb-2">
                  Selecione o Escopo da Exclusão:
                </label>
                <div className="space-y-2.5">
                  <label
                    onClick={() => setEscopoLimpeza('apenas_viatura')}
                    className={`flex items-start gap-3 p-3.5 rounded-2xl border transition-all cursor-pointer ${
                      escopoLimpeza === 'apenas_viatura'
                        ? 'bg-slate-800/80 border-sky-500/60 shadow-lg'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="escopo"
                      checked={escopoLimpeza === 'apenas_viatura'}
                      onChange={() => setEscopoLimpeza('apenas_viatura')}
                      className="mt-1 text-sky-500 focus:ring-0"
                    />
                    <div>
                      <span className="text-sm font-bold text-white block">
                        Apenas desta Viatura ({veiculoAtual?.placa || 'Selecionada'})
                      </span>
                      <span className="text-xs text-slate-400 mt-0.5 block">
                        Remove apenas os pontos de trajeto registrados para {veiculoAtual?.modelo || 'este veículo'} ({historico.length} pontos carregados).
                      </span>
                    </div>
                  </label>

                  <label
                    onClick={() => setEscopoLimpeza('todas_viaturas')}
                    className={`flex items-start gap-3 p-3.5 rounded-2xl border transition-all cursor-pointer ${
                      escopoLimpeza === 'todas_viaturas'
                        ? 'bg-red-950/30 border-red-500/60 shadow-lg shadow-red-950/40'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="escopo"
                      checked={escopoLimpeza === 'todas_viaturas'}
                      onChange={() => setEscopoLimpeza('todas_viaturas')}
                      className="mt-1 text-red-500 focus:ring-0"
                    />
                    <div>
                      <span className="text-sm font-bold text-red-300 block">
                        Zerar TODAS as Viaturas da Entidade ({tenantAtual?.nome || 'Entidade Ativa'})
                      </span>
                      <span className="text-xs text-slate-400 mt-0.5 block">
                        Remove completamente todo o histórico de rotas de todos os veículos vinculados a este tenant.
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-5 border-t border-slate-800 bg-slate-950/70 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setModalLimparAberto(false)}
                disabled={limpandoHistorico}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executarLimpeza}
                disabled={limpandoHistorico}
                className="flex items-center gap-2 px-5 py-2.5 bg-red-600 hover:bg-red-500 active:scale-95 text-white text-xs font-bold rounded-xl shadow-lg shadow-red-600/30 transition disabled:opacity-50 cursor-pointer"
              >
                {limpandoHistorico ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Limpando no D1...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>Confirmar Exclusão</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Aliases para compatibilidade total de importação
export const HistoricoTrajetosPage = HistoricoRotas;
export default HistoricoRotas;
