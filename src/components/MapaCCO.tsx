import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import { Veiculo, EventoAlerta } from '../types';
import { calcularStatusConexao } from '../utils/statusConexao';
import { telemetriaService } from '../services/telemetriaService';
import { supabaseApi } from '../services/supabaseApi';
import { supabase, isSupabaseConfigured, buscarTodosPontosPaginadosSupabase } from '../services/supabaseClient';
import { RouteMatchingService } from '../services/routeMatchingService';
import { SnapToRoadService } from '../services/snapToRoadService';
import { Crosshair, Route, Eye, EyeOff, Navigation2, Compass } from 'lucide-react';

interface MapaCCOProps {
  veiculos: Veiculo[];
  alertas: EventoAlerta[];
  veiculoSelecionadoId: string | number | null;
  onSelecionarVeiculo: (veiculoId: string | number | null) => void;
  camadaMapa: 'dark' | 'satellite' | 'streets';
  modoTelao?: boolean;
  focoManual?: { lat: number; lng: number; timestamp: number } | null;
}

// Cria ícone SVG vetorizado personalizado com rotação direcional (rumo 0-360°)
function criarIconeVeiculo(veiculo: Veiculo, temAlertaCritico: boolean, isSelecionado: boolean) {
  const statusInfo = calcularStatusConexao(veiculo);

  // Status Operacional:
  // - 'em_transito': marcador verde e com pulso ativo
  // - 'parado_ligado': marcador amarelo
  // - 'sem_sinal' (buffer local/zona de sombra): marcador âmbar pontilhado com pulso
  // - 'desligado' ou 'sem_alimentacao': marcador cinzento/offline
  const isSemSinalBuffer = statusInfo.status === 'sem_sinal';
  const isDesligado = statusInfo.status === 'desligado' || statusInfo.status === 'sem_alimentacao';
  const isEmTransito = veiculo.status_operacional === 'em_transito' && !isSemSinalBuffer && !isDesligado;
  const isParadoLigado = veiculo.status_operacional === 'parado_ligado' && !isSemSinalBuffer && !isDesligado;
  const isDisponivel = (veiculo.status_operacional === 'disponivel' || (!veiculo.motorista_id && !veiculo.motorista_ativo_id && !veiculo.motorista_ativo_nome)) && !isSemSinalBuffer && !isDesligado;

  let corBorda = '#64748b'; // Cinzento / Offline
  let corFundo = '#1e293b';

  if (isEmTransito) {
    corBorda = '#10b981'; // 🟢 Verde
    corFundo = '#065f46';
  } else if (isParadoLigado) {
    corBorda = '#f59e0b'; // 🟡 Amarelo
    corFundo = '#78350f';
  } else if (isSemSinalBuffer) {
    corBorda = '#fbbf24'; // 🟠 Âmbar (Sem Conexão / Buffer Local)
    corFundo = '#451a03';
  } else if (isDisponivel) {
    corBorda = '#38bdf8'; // 🔵 Azul Celeste (Disponível)
    corFundo = '#075985';
  } else {
    corBorda = '#64748b'; // Cinzento / Desligado
    corFundo = '#1e293b';
  }

  if (temAlertaCritico) {
    corBorda = '#ef4444'; // 🔴 Vermelho
    corFundo = '#7f1d1d';
  }

  const tamanho = isSelecionado ? 34 : 28;
  const metade = tamanho / 2;
  const rumo = veiculo?.ultimo_rumo || 0;

  const html = `
    <div style="position: relative; width: ${tamanho}px; height: ${tamanho}px;" class="cursor-pointer">
      ${temAlertaCritico ? `
        <div style="
          position: absolute; 
          inset: -4px; 
          border-radius: 9999px; 
          background-color: rgba(239, 68, 68, 0.4); 
          animation: pulse 1.5s cubic-bezier(0.4, 0, 0.6, 1) infinite;
        "></div>
      ` : isEmTransito ? `
        <div style="
          position: absolute; 
          inset: -4px; 
          border-radius: 9999px; 
          background-color: rgba(16, 185, 129, 0.35); 
          animation: pulse 1.8s cubic-bezier(0.4, 0, 0.6, 1) infinite;
        "></div>
      ` : isSemSinalBuffer ? `
        <div style="
          position: absolute; 
          inset: -4px; 
          border-radius: 9999px; 
          background-color: rgba(245, 158, 11, 0.35); 
          border: 1px dashed #f59e0b;
          animation: pulse 2.2s cubic-bezier(0.4, 0, 0.6, 1) infinite;
        "></div>
      ` : ''}

      ${isSelecionado ? `
        <div style="
          position: absolute; 
          inset: -3px; 
          border-radius: 9999px; 
          border: 2px solid #38bdf8; 
          animation: ping 2s cubic-bezier(0, 0, 0.2, 1) infinite;
        "></div>
      ` : ''}

      <div style="
        position: relative;
        width: 100%;
        height: 100%;
        background: ${corFundo};
        border: 2px solid ${corBorda};
        border-radius: 9999px;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 4px 10px rgba(0, 0, 0, 0.5);
        transform: rotate(${rumo}deg);
        transition: transform 0.4s ease;
      ">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${corBorda}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="12 2 19 21 12 17 5 21 12 2"></polygon>
        </svg>
      </div>

      <div style="
        position: absolute;
        bottom: -18px;
        left: 50%;
        transform: translateX(-50%);
        white-space: nowrap;
        background: rgba(11, 15, 23, 0.92);
        color: #f8fafc;
        border: 1px solid ${corBorda};
        border-radius: 4px;
        padding: 1px 5px;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.5px;
        font-family: monospace;
        box-shadow: 0 4px 6px -1px rgba(0,0,0,0.5);
      ">
        ${veiculo?.placa || 'Viatura'}
      </div>
    </div>
  `;

  return L.divIcon({
    html,
    className: 'custom-vehicle-marker',
    iconSize: [tamanho, tamanho],
    iconAnchor: [metade, metade],
    popupAnchor: [0, -metade - 8]
  });
}

export interface AnimacaoMarcadorState {
  frameId: number;
  inicioTimestamp: number;
  latOrigem: number;
  lngOrigem: number;
  latDestino: number;
  lngDestino: number;
  duracao: number;
}

// Guarda a referência de animação ativa de cada viatura para evitar conflitos de quadros
export const animacoesAtivas = new Map<string | number, number>();

export function deslizarMarcadorSuave(
  veiculoId: string | number,
  marker: L.Marker,
  novaLat: number,
  novaLng: number,
  duracaoMs: number = 3200
) {
  const posAtual = marker.getLatLng();
  const latOrigem = posAtual.lat;
  const lngOrigem = posAtual.lng;

  // Se a variação for desprezível (veículo imobilizado), apenas fixa a coordenada final
  const distDelta = Math.hypot(novaLat - latOrigem, novaLng - lngOrigem);
  if (distDelta < 0.00002) {
    marker.setLatLng([novaLat, novaLng]);
    return;
  }

  // Cancela animação anterior em execução se ainda estiver a decorrer
  if (animacoesAtivas.has(veiculoId)) {
    cancelAnimationFrame(animacoesAtivas.get(veiculoId)!);
    animacoesAtivas.delete(veiculoId);
  }

  const inicioTimestamp = performance.now();

  function animar(tempoAtual: number) {
    const decorrido = tempoAtual - inicioTimestamp;
    const progresso = Math.min(decorrido / duracaoMs, 1);

    // Interpolação linear simples (Lerp)
    const latIntermediaria = latOrigem + (novaLat - latOrigem) * progresso;
    const lngIntermediaria = lngOrigem + (novaLng - lngOrigem) * progresso;

    marker.setLatLng([latIntermediaria, lngIntermediaria]);

    if (progresso < 1) {
      const proximoFrame = requestAnimationFrame(animar);
      animacoesAtivas.set(veiculoId, proximoFrame);
    } else {
      animacoesAtivas.delete(veiculoId);
    }
  }

  const frameInicial = requestAnimationFrame(animar);
  animacoesAtivas.set(veiculoId, frameInicial);
}

// Mantido para compatibilidade retroativa
export const animarMovimentoMarcador = (
  marcadorLeaflet: any,
  posicaoInicial: [number, number],
  posicaoFinal: [number, number],
  duracaoMs: number = 3200
) => {
  if (!marcadorLeaflet) return;
  deslizarMarcadorSuave('temp-' + Math.random(), marcadorLeaflet, posicaoFinal[0], posicaoFinal[1], duracaoMs);
};

export const MapaCCO: React.FC<MapaCCOProps> = ({
  veiculos,
  alertas,
  veiculoSelecionadoId,
  onSelecionarVeiculo,
  camadaMapa,
  modoTelao = false,
  focoManual
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersGroupRef = useRef<L.LayerGroup | null>(null);
  const polylineGroupRef = useRef<L.LayerGroup | null>(null);
  const livePolylineRef = useRef<L.Polyline | null>(null);
  const markersByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const [exibirTrajeto, setExibirTrajeto] = useState<boolean>(false);
  const [mapaPronto, setMapaPronto] = useState<boolean>(false);
  const [seguirCamera, setSeguirCamera] = useState<boolean>(true);

  // Referências para controle de auto-enquadramento de frota multi-tenant
  const ultimoTenantOuFrotaRef = useRef<string>('');
  const jaEnquadrouFrotaRef = useRef<boolean>(false);

  // Ao trocar de viatura selecionada, ativa o seguidor e reseta traçado
  useEffect(() => {
    setExibirTrajeto(false);
    if (veiculoSelecionadoId) {
      setSeguirCamera(true);
    }
  }, [veiculoSelecionadoId]);

  // 3. Fallback Resiliente para Frota Nova: Centro geográfico do Brasil (sem mock de cidades)
  const obterCentroInicial = (): { center: [number, number]; zoom: number } => {
    if (veiculoSelecionadoId) {
      const vSel = (veiculos || []).find(v => String(v.id) === String(veiculoSelecionadoId));
      const lat = Number(vSel?.ultima_latitude);
      const lng = Number(vSel?.ultima_longitude);
      if (!isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)) {
        return { center: [lat, lng], zoom: 17 };
      }
    }

    const viaturasComGps = (veiculos || []).filter(v => {
      const lat = Number(v?.ultima_latitude);
      const lng = Number(v?.ultima_longitude);
      return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
    });

    if (viaturasComGps.length > 0) {
      return {
        center: [Number(viaturasComGps[0].ultima_latitude), Number(viaturasComGps[0].ultima_longitude)],
        zoom: 14
      };
    }

    // Fallback panorâmico nacional do Brasil para frota nova sem transmissões
    return { center: [-14.235, -51.925], zoom: 4 };
  };

  // 1. Auto-Enquadramento Dinâmico com Leaflet (fitBounds)
  const autoEnquadrarFrota = () => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const viaturasComGps = (veiculos || []).filter(v => {
      const lat = Number(v?.ultima_latitude);
      const lng = Number(v?.ultima_longitude);
      return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
    });

    if (viaturasComGps.length > 0) {
      jaEnquadrouFrotaRef.current = true;
      const bounds = L.latLngBounds(viaturasComGps.map(v => [Number(v.ultima_latitude), Number(v.ultima_longitude)]));
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
    } else {
      jaEnquadrouFrotaRef.current = false;
      map.setView([-14.235, -51.925], 4);
    }
  };

  // Inicializa mapa Leaflet
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const config = obterCentroInicial();
    const map = L.map(mapContainerRef.current, {
      center: config.center,
      zoom: config.zoom,
      zoomControl: !modoTelao,
      attributionControl: true
    });

    mapInstanceRef.current = map;
    markersGroupRef.current = L.layerGroup().addTo(map);
    polylineGroupRef.current = L.layerGroup().addTo(map);

    // Se o operador arrastar o mapa manualmente, desativa temporariamente a trava de câmera
    map.on('dragstart', () => {
      setSeguirCamera(false);
    });

    setMapaPronto(true);
    setTimeout(() => {
      map.invalidateSize();
    }, 200);

    // Auto-enquadramento inicial com fitBounds se houver viaturas e nenhuma selecionada
    if (!veiculoSelecionadoId) {
      const viaturasComGps = (veiculos || []).filter(v => {
        const lat = Number(v?.ultima_latitude);
        const lng = Number(v?.ultima_longitude);
        return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
      });

      if (viaturasComGps.length > 0) {
        jaEnquadrouFrotaRef.current = true;
        const bounds = L.latLngBounds(viaturasComGps.map(v => [Number(v.ultima_latitude), Number(v.ultima_longitude)]));
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
      }
    }

    return () => {
      setMapaPronto(false);
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Monitora alterações na frota para auto-enquadrar dinamicamente (troca de tenant / novas transmissões)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    // Se o usuário selecionou uma viatura, mantém o foco individual
    if (veiculoSelecionadoId) return;

    const viaturasComGps = (veiculos || []).filter(v => {
      const lat = Number(v?.ultima_latitude);
      const lng = Number(v?.ultima_longitude);
      return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
    });

    const chaveFrota = (veiculos || []).map(v => v.id).sort().join(',');
    const mudouFrota = chaveFrota !== ultimoTenantOuFrotaRef.current;
    const primeiraTransmissao = viaturasComGps.length > 0 && !jaEnquadrouFrotaRef.current;

    if (mudouFrota || primeiraTransmissao) {
      ultimoTenantOuFrotaRef.current = chaveFrota;
      autoEnquadrarFrota();
    }
  }, [veiculos, veiculoSelecionadoId]);

  // Altera a camada de mapa (Dark / Satellite / Streets)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    let url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    let subdomains: string | string[] = 'abc';
    let attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
    let className = 'map-tiles-dark-cco';

    if (camadaMapa === 'satellite') {
      url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
      attribution = 'Tiles &copy; Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community';
      subdomains = 'abc';
      className = '';
    } else if (camadaMapa === 'streets') {
      url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
      attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
      subdomains = 'abc';
      className = '';
    }

    tileLayerRef.current = L.tileLayer(url, {
      maxZoom: 19,
      subdomains,
      attribution,
      className
    }).addTo(map);
  }, [camadaMapa]);

  // Atualiza marcadores dos veículos com rumo vetorizado, movimentação contínua e popups ricos
  useEffect(() => {
    if (!mapaPronto) return;
    const map = mapInstanceRef.current;
    const markersGroup = markersGroupRef.current;
    if (!map || !markersGroup) return;

    const idsAtuais = new Set<string>();

    (veiculos || []).forEach((veiculo) => {
      if (!veiculo || !veiculo.id) return;
      const vId = String(veiculo.id);
      idsAtuais.add(vId);

      // Conversão segura de latitude e longitude (garantindo parsing de string ou number)
      const lat = typeof veiculo.ultima_latitude === 'number' 
        ? veiculo.ultima_latitude 
        : parseFloat(String(veiculo.ultima_latitude));
        
      const lng = typeof veiculo.ultima_longitude === 'number' 
        ? veiculo.ultima_longitude 
        : parseFloat(String(veiculo.ultima_longitude));

      // Validação estrita: se as coordenadas forem inválidas ou zero absoluto, pula este veículo
      if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) return;

      const temAlertaCritico = (alertas || []).some(
        (a) => String(a?.veiculo_id) === String(veiculo.id) && !a?.reconhecido
      );
      const isSelecionado = String(veiculo.id) === String(veiculoSelecionadoId);

      const icon = criarIconeVeiculo(veiculo, temAlertaCritico, isSelecionado);

      let marker = markersByIdRef.current.get(vId);

      if (marker) {
        // Interpolação cinemática contínua de marcador via deslizarMarcadorSuave
        deslizarMarcadorSuave(veiculo.id, marker, lat, lng, 3200);
        marker.setIcon(icon);
        marker.setZIndexOffset(isSelecionado ? 2000 : 1000);
      } else {
        // Criação inicial do marcador
        marker = L.marker([lat, lng], {
          icon,
          zIndexOffset: isSelecionado ? 2000 : 1000,
          title: `${veiculo.placa || 'Viatura'} - ${veiculo.modelo || ''}`
        });

        marker.on('click', () => {
          onSelecionarVeiculo(veiculo.id);
          map.flyTo([lat, lng], 16, { animate: true, duration: 1.0 });
        });

        markersGroup.addLayer(marker);
        markersByIdRef.current.set(vId, marker);
      }
    });

    // Limpeza segura de marcadores de viaturas removidas
    markersByIdRef.current.forEach((marker, id) => {
      if (!idsAtuais.has(id)) {
        markersGroup.removeLayer(marker);
        markersByIdRef.current.delete(id);
      }
    });
  }, [mapaPronto, veiculos, alertas, veiculoSelecionadoId]);

  // Traçado da rota em tempo real e foco na viatura selecionada
  useEffect(() => {
    const map = mapInstanceRef.current;
    const polyGroup = polylineGroupRef.current;
    if (!map || !polyGroup) return;

    if (!veiculoSelecionadoId) {
      polyGroup.clearLayers();
      livePolylineRef.current = null;
      return;
    }

    // 2. Foco Automático ao Selecionar Viatura com animação fluida (flyTo zoom 16)
    const viatura = (veiculos || []).find(v => String(v.id) === String(veiculoSelecionadoId));
    if (viatura) {
      const lat = Number(viatura.ultima_latitude);
      const lng = Number(viatura.ultima_longitude);
      if (!isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)) {
        map.flyTo([lat, lng], 16, { animate: true, duration: 1.2 });
      }
    }

    // 2. Carrega o histórico recente de coordenadas da viatura em historico_posicoes e traça o trajeto
    const carregarETraçarRota = async () => {
      const mapInst = mapInstanceRef.current;
      const polyGrp = polylineGroupRef.current;
      if (!polyGrp || !mapInst) return;

      // Se não houver viatura selecionada ou exibirTrajeto for falso, limpa as linhas imediatamente
      if (!veiculoSelecionadoId || !exibirTrajeto) {
        polyGrp.clearLayers();
        if (livePolylineRef.current) {
          mapInst.removeLayer(livePolylineRef.current);
          livePolylineRef.current = null;
        }
        return;
      }

      try {
        const vAtual = (veiculos || []).find(v => String(v.id) === String(veiculoSelecionadoId));
        let historico: any[] = [];
        const hoje = new Date().toISOString().slice(0, 10);

        // 1. Tenta buscar pontos no Supabase primeiro (FONTE NATIVA DE TELEMETRIA) com paginação completa
        if (isSupabaseConfigured && supabase) {
          try {
            const posSupabase = await buscarTodosPontosPaginadosSupabase(client =>
              client
                .from('historico_posicoes')
                .select('*')
                .eq('veiculo_id', String(veiculoSelecionadoId))
                .gte('capturado_em', `${hoje}T00:00:00Z`)
                .order('capturado_em', { ascending: true }),
              1000
            );

            if (posSupabase && posSupabase.length > 0) {
              historico = posSupabase.map((p: any) => ({
                id: p.id,
                tenant_id: p.tenant_id,
                veiculo_id: p.veiculo_id,
                dispositivo_id: p.dispositivo_id || 0,
                motorista_id: p.motorista_id || null,
                sessao_id: p.sessao_id || null,
                latitude: Number(p.latitude),
                longitude: Number(p.longitude),
                velocidade: Number(p.velocidade || 0),
                rumo: Number(p.rumo || 0),
                ignicao: Boolean(p.ignicao),
                temperatura_motor: p.temperatura_motor ? Number(p.temperatura_motor) : undefined,
                rpm: p.rpm ? Number(p.rpm) : undefined,
                tensao_bateria: p.tensao_bateria ? Number(p.tensao_bateria) : undefined,
                odometro: Number(p.odometro_km || p.odometro || 0),
                capturado_em: p.capturado_em || p.criado_em,
                data_hora: p.capturado_em || p.criado_em,
                data_hora_gps: p.capturado_em || p.criado_em
              }));
            }
          } catch (eSup) {
            console.warn('[MapaCCO] Erro ao buscar trajeto no Supabase, tentando fallback local:', eSup);
          }
        }

        // 2. Se não encontrou no Supabase, busca por sessão ativa no cache local
        if (!historico || historico.length === 0) {
          let sAtiva = null;
          const isDisponivelOuLivre = vAtual?.status_operacional === 'disponivel' && !vAtual?.em_viagem && !vAtual?.motorista_id && !vAtual?.motorista_ativo_id;
          if (!isDisponivelOuLivre) {
            sAtiva = await supabaseApi.getSessaoAtivaVeiculo(veiculoSelecionadoId);
          }

          if (sAtiva && sAtiva.iniciado_em) {
            historico = await supabaseApi.getHistoricoPeriodo(
              veiculoSelecionadoId,
              sAtiva.iniciado_em,
              sAtiva.finalizado_em || null,
              sAtiva.motorista_id,
              sAtiva.id
            );
          }
        }

        // 3. Se ainda não encontrou, busca última sessão do dia no Supabase/cache
        if (!historico || historico.length === 0) {
          const todasSessoes = await supabaseApi.getSessoesViatura(veiculoSelecionadoId);
          const sessaoHoje = (todasSessoes || []).find(s => {
            const dataSessao = (s.iniciado_em || '').slice(0, 10);
            return dataSessao === hoje;
          });

          if (sessaoHoje && sessaoHoje.iniciado_em) {
            historico = await supabaseApi.getHistoricoPeriodo(
              veiculoSelecionadoId,
              sessaoHoje.iniciado_em,
              sessaoHoje.finalizado_em || null,
              sessaoHoje.motorista_id,
              sessaoHoje.id
            );
          }
        }

        // 4. Caso ainda assim não haja sessões, busca histórico direto da data de hoje para a viatura
        if (!historico || historico.length === 0) {
          const tid = vAtual?.tenant_id || supabaseApi.getTenantAtivoId();
          historico = await supabaseApi.getHistorico(veiculoSelecionadoId, tid, 'hoje');
        }

        if (!historico || historico.length === 0) {
          polyGrp.clearLayers();
          if (livePolylineRef.current) {
            mapInst.removeLayer(livePolylineRef.current);
            livePolylineRef.current = null;
          }
          return;
        }

        // Conecta a posição instantânea atual do veículo se houver pelo menos 1 coordenada registrada
        if (vAtual && historico.length > 0) {
          const latAtual = Number(vAtual.ultima_latitude);
          const lngAtual = Number(vAtual.ultima_longitude);
          if (!isNaN(latAtual) && !isNaN(lngAtual) && (latAtual !== 0 || lngAtual !== 0)) {
            const ultimo = historico[historico.length - 1];
            if (
              !ultimo ||
              Number(ultimo.latitude) !== latAtual ||
              Number(ultimo.longitude) !== lngAtual
            ) {
              historico.push({
                ...ultimo,
                latitude: latAtual,
                longitude: lngAtual,
                velocidade: vAtual.ultima_velocidade,
                rumo: vAtual.ultimo_rumo,
                data_hora_gps: new Date().toISOString()
              });
            }
          }
        }

        // Extrai todas as coordenadas sequenciais da sessão / dia
        const coordenadasDoTrajeto: [number, number][] = historico
          .map(h => [Number(h.latitude), Number(h.longitude)] as [number, number])
          .filter(([lat, lng]) => !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0));

        if (coordenadasDoTrajeto.length < 2) {
          polyGrp.clearLayers();
          if (livePolylineRef.current) {
            mapInst.removeLayer(livePolylineRef.current);
            livePolylineRef.current = null;
          }
          return;
        }

        // Processa os pontos através do RouteMatchingService (filtro cinemático + segmentação + OSRM match)
        const segmentosProcessados = await RouteMatchingService.processarTrajetoCompleto(historico);

        // Limpa camadas anteriores de traçado antes de renderizar os novos segmentos
        polyGrp.clearLayers();
        if (livePolylineRef.current) {
          mapInst.removeLayer(livePolylineRef.current);
          livePolylineRef.current = null;
        }

        let totalPontosValidos = 0;
        let primeiroPonto: [number, number] | null = null;
        let ultimoPonto: [number, number] | null = null;

        // Se o processamento do RouteMatching retornar segmentos, renderiza com destaque
        if (segmentosProcessados && segmentosProcessados.length > 0) {
          segmentosProcessados.forEach((seg) => {
            let coordsSeg = (seg?.coordenadas || []).filter(
              (c: any) =>
                Array.isArray(c) &&
                c.length >= 2 &&
                !isNaN(Number(c[0])) &&
                !isNaN(Number(c[1])) &&
                (Number(c[0]) !== 0 || Number(c[1]) !== 0)
            ) as [number, number][];
            if (coordsSeg.length < 2) return;

            // Para segmentos sem match viário direto (seg.tipo !== 'rua'), aplica densificação/suavização
            // evitando linhas retas secas cortando quarteirões
            if (seg.tipo !== 'rua') {
              try {
                const suavizados = SnapToRoadService.densificarESuavizar(
                  coordsSeg.map(c => ({ lat: c[0], lng: c[1] })),
                  16,
                  5
                );
                if (suavizados && suavizados.length >= 2) {
                  coordsSeg = suavizados.map(p => [p.lat, p.lng] as [number, number]);
                }
              } catch (e) {
                console.warn('[MapaCCO] Falha ao suavizar segmento do trajeto:', e);
              }
            }

            totalPontosValidos += coordsSeg.length;
            if (!primeiroPonto) primeiroPonto = coordsSeg[0];
            ultimoPonto = coordsSeg[coordsSeg.length - 1];

            // Traçado com destaque vibrante:
            // 1. Glow amarelo/dourado de fundo
            L.polyline(coordsSeg, {
              color: '#fbbf24', // Âmbar/Amarelo Glow
              weight: 8,
              opacity: 0.35,
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(polyGrp);

            // 2. Linha principal em Amarelo/Ouro vibrante (#eab308 / #facc15)
            L.polyline(coordsSeg, {
              color: '#eab308', // Linha amarela destacada do percurso
              weight: 5,
              opacity: 0.95,
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(polyGrp);
          });
        }

        // Fallback resiliente: se o matching inicial não gerou polilinhas, tenta ajustar na malha viária
        // ou aplica densificação/suavização antes de desenhar (sem traçar reta seca direta)
        if (totalPontosValidos === 0 && coordenadasDoTrajeto.length >= 2) {
          let coordsFallbackRender: [number, number][] = coordenadasDoTrajeto;
          try {
            const ajustadas = await SnapToRoadService.ajustarNaMalhaViaria(
              coordenadasDoTrajeto.map(c => ({ lat: c[0], lng: c[1] }))
            );
            if (ajustadas && ajustadas.length >= 2) {
              coordsFallbackRender = ajustadas.map(p => [p.lat, p.lng] as [number, number]);
            } else {
              const suavizadas = SnapToRoadService.densificarESuavizar(
                coordenadasDoTrajeto.map(c => ({ lat: c[0], lng: c[1] })),
                16,
                5
              );
              if (suavizadas && suavizadas.length >= 2) {
                coordsFallbackRender = suavizadas.map(p => [p.lat, p.lng] as [number, number]);
              }
            }
          } catch {
            try {
              const suavizadas = SnapToRoadService.densificarESuavizar(
                coordenadasDoTrajeto.map(c => ({ lat: c[0], lng: c[1] })),
                16,
                5
              );
              if (suavizadas && suavizadas.length >= 2) {
                coordsFallbackRender = suavizadas.map(p => [p.lat, p.lng] as [number, number]);
              }
            } catch {}
          }

          primeiroPonto = coordsFallbackRender[0];
          ultimoPonto = coordsFallbackRender[coordsFallbackRender.length - 1];
          totalPontosValidos = coordsFallbackRender.length;

          // Glow amarelo
          L.polyline(coordsFallbackRender, {
            color: '#fbbf24',
            weight: 8,
            opacity: 0.35,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(polyGrp);

          // Linha amarela destacada
          L.polyline(coordsFallbackRender, {
            color: '#eab308',
            weight: 5,
            opacity: 0.95,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(polyGrp);
        }

        // Marcadores discretos (Bolinhas Verde e Vermelha) no início e fim do trajeto
        if (primeiroPonto) {
          L.circleMarker(primeiroPonto, {
            radius: 6,
            color: '#FFFFFF',
            fillColor: '#10B981', // Verde Início
            fillOpacity: 1,
            weight: 2
          }).bindPopup('Início da Corrida / Dia')
            .addTo(polyGrp);
        }

        if (ultimoPonto && totalPontosValidos > 1 && (primeiroPonto![0] !== ultimoPonto[0] || primeiroPonto![1] !== ultimoPonto[1])) {
          L.circleMarker(ultimoPonto, {
            radius: 6,
            color: '#FFFFFF',
            fillColor: '#EF4444', // Vermelho Fim
            fillOpacity: 1,
            weight: 2
          }).bindPopup('Fim da Corrida / Atual')
            .addTo(polyGrp);
        }

        // Se a opção "Seguir Carro" estiver ativa, centraliza suavemente no último ponto
        if (seguirCamera && ultimoPonto) {
          mapInst.panTo(ultimoPonto, { animate: true, duration: 1.0 });
        }
      } catch (err) {
        console.warn('[MapaCCO] Erro ao carregar trajeto da viatura:', err);
      }
    };

    carregarETraçarRota();

    // 3. Mantém atualização automática a cada 4 segundos somente se o trajeto estiver ativado
    let intervalId: any = null;
    if (exibirTrajeto) {
      intervalId = setInterval(() => {
        carregarETraçarRota();
      }, 4000);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [veiculoSelecionadoId, exibirTrajeto]);

  // Modo Seguidor de Câmera Sob Demanda (Trava Cabine)
  // Quando ativado e houver uma viatura selecionada em movimento:
  // map.panTo([lat, lng], { animate: true, duration: 1.5, easeLinearity: 0.25 });
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !veiculoSelecionadoId || !seguirCamera) return;

    const veiculo = (veiculos || []).find(v => String(v.id) === String(veiculoSelecionadoId));
    if (veiculo) {
      const lat = Number(veiculo.ultima_latitude);
      const lng = Number(veiculo.ultima_longitude);
      if (!isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)) {
        map.panTo([lat, lng], { animate: true, duration: 2.5, easeLinearity: 0.25 });
      }
    }
  }, [veiculos, veiculoSelecionadoId, seguirCamera]);

  // Atende a cliques manuais de foco (como na lista de viaturas) com flyTo zoom 16
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !focoManual) return;
    map.flyTo([focoManual.lat, focoManual.lng], 16, { animate: true, duration: 1.2 });
  }, [focoManual]);

  const veiculoSelecionado = (veiculos || []).find(v => String(v.id) === String(veiculoSelecionadoId));

  return (
    <div className="relative w-full h-full min-h-[380px] rounded-2xl overflow-hidden border border-slate-800 shadow-2xl">
      <div ref={mapContainerRef} className="w-full h-full z-0" />

      {/* Botões de Controle no Topo Direito */}
      <div className="absolute top-3 right-3 z-[1000] flex items-center gap-2">
        {/* Botão Flutuante Modo Seguidor de Câmera / Trava Cabine Sob Demanda */}
        {veiculoSelecionadoId && (
          <button
            type="button"
            onClick={() => {
              setSeguirCamera(prev => {
                const proximo = !prev;
                if (proximo && mapInstanceRef.current && veiculoSelecionado) {
                  const lat = Number(veiculoSelecionado.ultima_latitude);
                  const lng = Number(veiculoSelecionado.ultima_longitude);
                  if (!isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)) {
                    mapInstanceRef.current.panTo([lat, lng], { animate: true, duration: 1.2, easeLinearity: 0.25 });
                  }
                }
                return proximo;
              });
            }}
            title={seguirCamera ? "Trava de câmera ligada: acompanhando o carro em tempo real (clique para pausar)" : "Centralizar no carro e ativar seguidor automático"}
            className={`px-3 py-1.5 rounded-xl border shadow-lg text-xs font-semibold flex items-center gap-1.5 backdrop-blur transition-all active:scale-95 cursor-pointer ${
              seguirCamera
                ? 'bg-emerald-600/90 hover:bg-emerald-500 text-white border-emerald-400/50 shadow-emerald-600/30'
                : 'bg-slate-900/90 hover:bg-slate-800 text-slate-300 hover:text-white border-slate-700/80'
            }`}
          >
            <Navigation2 className={`w-3.5 h-3.5 transition-transform ${seguirCamera ? 'rotate-45 text-emerald-200' : 'text-slate-400'}`} />
            <span>{seguirCamera ? 'Seguindo Carro' : 'Seguir Automático'}</span>
            <span className={`w-2 h-2 rounded-full ${seguirCamera ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
          </button>
        )}

        {/* Botão Sob Demanda: Ocultar / Exibir Linha do Percurso (quando viatura selecionada) */}
        {veiculoSelecionadoId && (
          <button
            type="button"
            onClick={() => setExibirTrajeto(prev => !prev)}
            title={exibirTrajeto ? "Ocultar linha do percurso no mapa" : "Exibir traçado do percurso desta viatura"}
            className={`px-3 py-1.5 rounded-xl border shadow-lg text-xs font-semibold flex items-center gap-1.5 backdrop-blur transition-all active:scale-95 cursor-pointer ${
              exibirTrajeto
                ? 'bg-sky-600/90 hover:bg-sky-500 text-white border-sky-400/50 shadow-sky-600/30'
                : 'bg-slate-900/90 hover:bg-slate-800 text-slate-300 hover:text-white border-slate-700/80'
            }`}
          >
            <Route className="w-3.5 h-3.5" />
            <span>{exibirTrajeto ? 'Ocultar Trajeto' : 'Exibir Trajeto'}</span>
            {exibirTrajeto ? (
              <EyeOff className="w-3 h-3 text-sky-200" />
            ) : (
              <Eye className="w-3 h-3 text-slate-400" />
            )}
          </button>
        )}

        {/* Botão de Enquadramento Automático da Frota (fitBounds) */}
        <button
          type="button"
          onClick={() => {
            if (veiculoSelecionadoId) {
              onSelecionarVeiculo(null);
            }
            autoEnquadrarFrota();
          }}
          title="Auto-enquadrar toda a frota no mapa (fitBounds)"
          className="bg-slate-900/90 hover:bg-slate-800 text-sky-400 hover:text-white px-3 py-1.5 rounded-xl border border-slate-700/80 shadow-lg text-xs font-semibold flex items-center gap-1.5 backdrop-blur transition active:scale-95 cursor-pointer"
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span>Enquadrar Frota</span>
        </button>
      </div>
    </div>
  );
};
