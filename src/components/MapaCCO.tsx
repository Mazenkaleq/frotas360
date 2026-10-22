import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import { Veiculo, EventoAlerta } from '../types';
import { calcularStatusConexao } from '../utils/statusConexao';
import { telemetriaService } from '../services/telemetriaService';
import { d1Api } from '../services/d1Api';
import { Crosshair, Route, Eye, EyeOff } from 'lucide-react';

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
  // - 'desligado' ou sem comunicação (> 3 min): marcador cinzento/offline
  const isSemComunicacao = statusInfo.status === 'sem_sinal' || veiculo.status_operacional === 'sem_comunicacao';
  const isEmTransito = veiculo.status_operacional === 'em_transito' && !isSemComunicacao;
  const isParadoLigado = veiculo.status_operacional === 'parado_ligado' && !isSemComunicacao;
  const isDisponivel = (veiculo.status_operacional === 'disponivel' || (!veiculo.motorista_ativo_id && !veiculo.turno_iniciado_em)) && !isSemComunicacao;

  let corBorda = '#64748b'; // Cinzento / Offline
  let corFundo = '#1e293b';

  if (isEmTransito) {
    corBorda = '#10b981'; // 🟢 Verde
    corFundo = '#065f46';
  } else if (isParadoLigado) {
    corBorda = '#f59e0b'; // 🟡 Amarelo
    corFundo = '#78350f';
  } else if (isDisponivel) {
    corBorda = '#38bdf8'; // 🔵 Azul Celeste (Disponível)
    corFundo = '#075985';
  } else {
    corBorda = '#64748b'; // Cinzento / Offline
    corFundo = '#1e293b';
  }

  if (temAlertaCritico) {
    corBorda = '#ef4444'; // 🔴 Vermelho
    corFundo = '#7f1d1d';
  }

  const tamanho = isSelecionado ? 48 : 40;
  const metade = tamanho / 2;
  const rumo = veiculo?.ultimo_rumo || 0;

  const html = `
    <div style="position: relative; width: ${tamanho}px; height: ${tamanho}px;" class="cursor-pointer">
      ${temAlertaCritico ? `
        <div style="
          position: absolute; 
          inset: -6px; 
          border-radius: 9999px; 
          background-color: rgba(239, 68, 68, 0.4); 
          animation: pulse 1.5s cubic-bezier(0.4, 0, 0.6, 1) infinite;
        "></div>
      ` : isEmTransito ? `
        <div style="
          position: absolute; 
          inset: -6px; 
          border-radius: 9999px; 
          background-color: rgba(16, 185, 129, 0.35); 
          animation: pulse 1.8s cubic-bezier(0.4, 0, 0.6, 1) infinite;
        "></div>
      ` : ''}

      ${isSelecionado ? `
        <div style="
          position: absolute; 
          inset: -4px; 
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
        border: 2.5px solid ${corBorda};
        border-radius: 9999px;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.6);
        transform: rotate(${rumo}deg);
        transition: transform 0.4s ease;
      ">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${corBorda}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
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
  const [exibirTrajeto, setExibirTrajeto] = useState<boolean>(false);

  // Referências para controle de auto-enquadramento de frota multi-tenant
  const ultimoTenantOuFrotaRef = useRef<string>('');
  const jaEnquadrouFrotaRef = useRef<boolean>(false);

  // Reseta a exibição do trajeto ao trocar de viatura selecionada
  useEffect(() => {
    setExibirTrajeto(false);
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

  // Atualiza marcadores dos veículos com rumo vetorizado e popups ricos
  useEffect(() => {
    const map = mapInstanceRef.current;
    const markersGroup = markersGroupRef.current;
    if (!map || !markersGroup) return;

    markersGroup.clearLayers();

    (veiculos || []).forEach(veiculo => {
      if (!veiculo) return;
      const lat = Number(veiculo.ultima_latitude);
      const lng = Number(veiculo.ultima_longitude);
      if (isNaN(lat) || isNaN(lng)) return;

      const temAlertaCritico = (alertas || []).some(
        a => String(a?.veiculo_id) === String(veiculo.id) && !a?.reconhecido
      );
      const isSelecionado = String(veiculo.id) === String(veiculoSelecionadoId);

      const icon = criarIconeVeiculo(veiculo, temAlertaCritico, isSelecionado);

      const marker = L.marker([lat, lng], {
        icon,
        title: `${veiculo.placa || 'Viatura'} - ${veiculo.modelo || ''}`
      });

      // Status operacional & Conexão Real (Híbrido Celular / OBD2)
      const statusInfo = calcularStatusConexao(veiculo);

      // Métricas de telemetria ECU & Consumo de combustível
      const telemetria = telemetriaService.calcularMetricas({
        velocidade_kmh: veiculo.ultima_velocidade,
        rpm: veiculo.ultimo_rpm,
        temperatura_motor: veiculo.ultima_temperatura_motor,
        nivel_combustivel_pct: veiculo.ultimo_nivel_combustivel,
        tensao_bateria_v: veiculo.ultima_tensao_bateria,
        tipo_combustivel: veiculo.tipo_combustivel,
        ignicao: veiculo.ultima_ignicao
      });

      // Cores para o badge de conexão
      const corStatusHex = statusInfo.status === 'online' ? '#10b981' : statusInfo.status === 'sem_sinal' ? '#f59e0b' : '#94a3b8';
      const bgStatusHex = statusInfo.status === 'online' ? 'rgba(16, 185, 129, 0.15)' : statusInfo.status === 'sem_sinal' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(148, 163, 184, 0.15)';

      // Alerta de cor da Temperatura do Motor (Verde <= 95°C | Amarelo 96-105°C | Vermelho > 105°C)
      let corTemp = '#10b981';
      let bgTemp = 'rgba(16, 185, 129, 0.2)';
      let labelTemp = 'Normal';
      if (telemetria.temperatura_status === 'critico') {
        corTemp = '#ef4444';
        bgTemp = 'rgba(239, 68, 68, 0.25)';
        labelTemp = 'Superaquecimento';
      } else if (telemetria.temperatura_status === 'alerta') {
        corTemp = '#f59e0b';
        bgTemp = 'rgba(245, 158, 11, 0.2)';
        labelTemp = 'Atenção';
      }

      // Cor da barra de progresso do tanque de combustível
      const corTanque = telemetria.nivel_tanque_pct <= 15 ? '#ef4444' : telemetria.nivel_tanque_pct <= 30 ? '#f59e0b' : '#10b981';

      const isExclusivoCelular = 
        (veiculo.tipo_fonte_rastreamento === 'celular' || veiculo.fonte_dado === 'celular' || (veiculo as any).origem_rastreamento === 'celular') &&
        veiculo.tipo_fonte_rastreamento !== 'obd_bluetooth' &&
        veiculo.tipo_fonte_rastreamento !== 'obd_4g' &&
        veiculo.tipo_fonte_rastreamento !== 'obd2';

      const tooltipObd = 'Disponível com leitor OBD2 Bluetooth ou Rastreador 4G';

      const popupHtml = `
        <div style="font-family: 'Inter', sans-serif; min-width: 260px; padding: 4px;">
          <!-- Cabeçalho do Popup com Placa e Badges -->
          <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #374151; padding-bottom: 6px; margin-bottom: 8px;">
            <div>
              <span style="font-weight: 800; font-size: 14px; color: #ffffff; letter-spacing: 0.5px;">${veiculo.placa} - ${veiculo.modelo}</span>
              <span style="font-size: 11px; color: #94a3b8; display: block;">${veiculo.marca}${veiculo.ano ? ` • ${veiculo.ano}` : ''}</span>
            </div>
            
            <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
              <!-- Badge da Fonte: 📱 Celular GPS | 🔵 OBD2 Bluetooth + Celular | 🔌 OBD2 4G Nativo -->
              <span style="font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 9999px; background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3);">
                ${statusInfo.badgeFonte}
              </span>
              
              <!-- Badge de Status Real de Conexão -->
              <span style="font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 9999px; background: ${bgStatusHex}; color: ${corStatusHex}; border: 1px solid ${corStatusHex}40;">
                ● ${statusInfo.label}
              </span>
            </div>
          </div>

          <!-- Status de Coleta e Precisão -->
          <div style="display: flex; justify-content: space-between; align-items: center; font-size: 10px; color: #94a3b8; margin-bottom: 8px; background: rgba(15, 23, 42, 0.6); padding: 4px 6px; border-radius: 6px;">
            <span>⏱️ ${statusInfo.ultimaColetaTexto}</span>
            ${veiculo.precisao_gps ? `<span style="color: #38bdf8;">± ${veiculo.precisao_gps}m precisão</span>` : ''}
          </div>

          <!-- Seção de Telemetria: Consumo & Nível de Combustível -->
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px;">
            <div style="background: rgba(15, 23, 42, 0.7); padding: 5px 6px; border-radius: 6px; border: 1px solid rgba(56, 189, 248, 0.2);">
              <span style="color: #38bdf8; font-size: 9px; font-weight: 700; text-transform: uppercase; display: block; margin-bottom: 2px;">
                ⛽ Consumo
              </span>
              <span style="font-family: monospace; font-size: 11px; font-weight: 700; color: ${isExclusivoCelular ? '#94a3b8' : '#67e8f9'};" title="${isExclusivoCelular ? tooltipObd : ''}">
                ${isExclusivoCelular ? '-- (Requer OBD2)' : telemetria.texto_consumo}
              </span>
            </div>

            <div style="background: rgba(15, 23, 42, 0.7); padding: 5px 6px; border-radius: 6px; border: 1px solid rgba(245, 158, 11, 0.2);">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
                <span style="color: #f59e0b; font-size: 9px; font-weight: 700; text-transform: uppercase;">🛢️ Tanque</span>
                <span style="color: ${isExclusivoCelular ? '#94a3b8' : '#ffffff'}; font-size: 10px; font-weight: 700; font-family: monospace;" title="${isExclusivoCelular ? tooltipObd : ''}">
                  ${isExclusivoCelular ? 'Requer OBD2' : `${telemetria.nivel_tanque_pct}%`}
                </span>
              </div>
              <div style="width: 100%; height: 4px; background: #334155; border-radius: 9999px; overflow: hidden;">
                <div style="width: ${isExclusivoCelular ? 0 : telemetria.nivel_tanque_pct}%; height: 100%; background: ${corTanque}; border-radius: 9999px;"></div>
              </div>
            </div>
          </div>

          <!-- Métricas de Velocidade, ECU & Saúde do Motor -->
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; font-size: 11px;">
            <div style="background: rgba(31, 41, 55, 0.6); padding: 5px 6px; border-radius: 6px; border: 1px solid rgba(56, 189, 248, 0.3);">
              <span style="color: #38bdf8; font-size: 9px; display: block; font-weight: 700;">Velocidade GPS:</span>
              <strong style="color: #ffffff; font-size: 13px; font-family: monospace;">${veiculo.ultima_velocidade} km/h</strong>
            </div>

            <div style="background: rgba(31, 41, 55, 0.6); padding: 5px 6px; border-radius: 6px; border: 1px solid ${isExclusivoCelular ? '#475569' : corTemp + '30'};">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="color: #94a3b8; font-size: 9px;">Temp. Motor:</span>
                ${isExclusivoCelular ? '' : `<span style="font-size: 8px; font-weight: 700; color: ${corTemp}; background: ${bgTemp}; padding: 1px 4px; border-radius: 3px;">${labelTemp}</span>`}
              </div>
              <strong style="color: ${isExclusivoCelular ? '#94a3b8' : corTemp}; font-size: 11px; font-family: monospace;" title="${isExclusivoCelular ? tooltipObd : ''}">
                ${isExclusivoCelular ? '-- (Requer OBD2)' : `${telemetria.temperatura_motor} °C`}
              </strong>
            </div>

            <div style="background: rgba(31, 41, 55, 0.6); padding: 5px 6px; border-radius: 6px;">
              <span style="color: #94a3b8; font-size: 9px; display: block;">Bateria / Alternador:</span>
              <strong style="color: ${isExclusivoCelular ? '#94a3b8' : '#ffffff'}; font-size: 11px; font-family: monospace;" title="${isExclusivoCelular ? tooltipObd : ''}">
                ${isExclusivoCelular ? '-- (Requer OBD2)' : `${telemetria.tensao_v.toFixed(1)} V`}
              </strong>
            </div>

            <div style="background: rgba(31, 41, 55, 0.6); padding: 5px 6px; border-radius: 6px;">
              <span style="color: #94a3b8; font-size: 9px; display: block;">Status / Turno:</span>
              <strong style="color: ${veiculo.status_operacional === 'em_transito' ? '#34d399' : veiculo.status_operacional === 'parado_ligado' ? '#f59e0b' : veiculo.status_operacional === 'disponivel' ? '#38bdf8' : '#94a3b8'}; font-size: 11px;">
                ${veiculo.status_operacional === 'em_transito' ? '🟢 Em Turno' : veiculo.status_operacional === 'parado_ligado' ? '🟡 Parado Ligado' : veiculo.status_operacional === 'disponivel' ? '🔵 Disponível' : '🔴 Desligado'}
              </strong>
            </div>
          </div>

          <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid #374151; font-size: 10px; color: #94a3b8; display: flex; justify-content: space-between; align-items: center;">
            <span>Condutor Atual: <strong style="color: ${veiculo.motorista_ativo_nome ? '#34d399' : '#e2e8f0'};">${veiculo.motorista_ativo_nome || veiculo.motorista?.nome || 'Viatura Livre'}</strong></span>
            <span>Rumo: ${veiculo.ultimo_rumo}°</span>
          </div>
        </div>
      `;

      marker.bindPopup(popupHtml);

      marker.on('click', () => {
        onSelecionarVeiculo(veiculo.id);
        map.flyTo([lat, lng], 16, { animate: true, duration: 1.2 });
      });

      markersGroup.addLayer(marker);
    });
  }, [veiculos, alertas, veiculoSelecionadoId]);

  // Traçado da rota em tempo real e foco na viatura selecionada
  useEffect(() => {
    const map = mapInstanceRef.current;
    const polyGroup = polylineGroupRef.current;
    if (!map || !polyGroup) return;

    if (!veiculoSelecionadoId) {
      polyGroup.clearLayers();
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
      if (!polylineGroupRef.current) return;

      // Se não houver viatura selecionada ou exibirTrajeto for falso, limpa as linhas imediatamente
      if (!veiculoSelecionadoId || !exibirTrajeto) {
        polylineGroupRef.current.clearLayers();
        return;
      }

      try {
        const vAtual = (veiculos || []).find(v => String(v.id) === String(veiculoSelecionadoId));

        // Regra simplificada: viatura selecionada com condutor ou turno ativo
        const temCondutorOuTurnoAtivo = Boolean(
          vAtual && (
            vAtual.status_operacional === 'em_transito' ||
            vAtual.status_operacional === 'parado_ligado' ||
            vAtual.motorista_ativo_nome ||
            vAtual.motorista_id ||
            vAtual.motorista?.nome
          )
        );

        if (!temCondutorOuTurnoAtivo) {
          polylineGroupRef.current.clearLayers();
          return;
        }

        // Busca os pontos de hoje da viatura sem filtros rígidos de fuso ou início
        const historico = await d1Api.getHistorico(veiculoSelecionadoId, undefined, 'hoje');
        const coordenadas: [number, number][] = [];

        if (Array.isArray(historico)) {
          historico.forEach(p => {
            const lat = Number(p.latitude);
            const lng = Number(p.longitude);
            if (!isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)) {
              coordenadas.push([lat, lng]);
            }
          });
        }

        // Conecta a posição instantânea atual do veículo se houver pelo menos 1 coordenada registrada
        if (vAtual && coordenadas.length > 0) {
          const latAtual = Number(vAtual.ultima_latitude);
          const lngAtual = Number(vAtual.ultima_longitude);
          if (!isNaN(latAtual) && !isNaN(lngAtual) && (latAtual !== 0 || lngAtual !== 0)) {
            const ultimo = coordenadas[coordenadas.length - 1];
            if (!ultimo || ultimo[0] !== latAtual || ultimo[1] !== lngAtual) {
              coordenadas.push([latAtual, lngAtual]);
            }
          }
        }

        // Se houver 2 ou mais coordenadas, desenhe a polilinha azul e o marcador de partida imediatamente:
        if (coordenadas.length >= 2) {
          polylineGroupRef.current.clearLayers();

          // Glow de fundo
          L.polyline(coordenadas, {
            color: '#38bdf8',
            weight: 7,
            opacity: 0.35,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(polylineGroupRef.current);

          // Polilinha azul da rota
          L.polyline(coordenadas, {
            color: '#0284c7',
            weight: 4,
            opacity: 0.95,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(polylineGroupRef.current);

          // Marcador de partida do turno
          L.circleMarker(coordenadas[0], {
            radius: 6,
            color: '#10b981',
            fillColor: '#10b981',
            fillOpacity: 1,
            weight: 2
          }).bindTooltip('Ponto de Partida', { permanent: false, direction: 'top' })
            .addTo(polylineGroupRef.current);
        } else {
          polylineGroupRef.current.clearLayers();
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

  // Acompanhamento suave da movimentação do veículo selecionado quando as coordenadas mudarem
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !veiculoSelecionadoId) return;

    const veiculo = (veiculos || []).find(v => String(v.id) === String(veiculoSelecionadoId));
    if (veiculo) {
      const lat = Number(veiculo.ultima_latitude);
      const lng = Number(veiculo.ultima_longitude);
      if (!isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)) {
        map.panTo([lat, lng], { animate: true, duration: 1.0 });
      }
    }
  }, [veiculos, veiculoSelecionadoId]);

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
