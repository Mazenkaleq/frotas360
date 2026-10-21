import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Veiculo, EventoAlerta } from '../types';
import { calcularStatusConexao } from '../utils/statusConexao';
import { telemetriaService } from '../services/telemetriaService';

interface MapaCCOProps {
  veiculos: Veiculo[];
  alertas: EventoAlerta[];
  veiculoSelecionadoId: string | number | null;
  onSelecionarVeiculo: (veiculoId: string | number) => void;
  camadaMapa: 'dark' | 'satellite' | 'streets';
  modoTelao?: boolean;
}

// Cria ícone SVG vetorizado personalizado com rotação direcional (rumo 0-360°)
function criarIconeVeiculo(veiculo: Veiculo, temAlertaCritico: boolean, isSelecionado: boolean) {
  let corBorda = '#10b981'; // Em trânsito (verde)
  let corFundo = '#065f46';
  
  if (veiculo.status_operacional === 'parado_ligado') {
    corBorda = '#f59e0b'; // Amarelo
    corFundo = '#78350f';
  } else if (veiculo.status_operacional === 'desligado') {
    corBorda = '#94a3b8'; // Cinza
    corFundo = '#1e293b';
  }

  if (temAlertaCritico) {
    corBorda = '#ef4444'; // Vermelho pulsante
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
  modoTelao = false
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersGroupRef = useRef<L.LayerGroup | null>(null);
  const polylineGroupRef = useRef<L.LayerGroup | null>(null);

  // Inicializa mapa Leaflet
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    // Coordenadas iniciais: Grande São Paulo (centro operacional da frota)
    const map = L.map(mapContainerRef.current, {
      center: [-23.4500, -46.7500],
      zoom: 11,
      zoomControl: !modoTelao,
      attributionControl: true
    });

    mapInstanceRef.current = map;
    markersGroupRef.current = L.layerGroup().addTo(map);
    polylineGroupRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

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

          <!-- Seção de Telemetria Avançada: Consumo & Nível de Combustível -->
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px;">
            <div style="background: rgba(15, 23, 42, 0.7); padding: 5px 6px; border-radius: 6px; border: 1px solid rgba(56, 189, 248, 0.2);">
              <span style="color: #38bdf8; font-size: 9px; font-weight: 700; text-transform: uppercase; display: block; margin-bottom: 2px;">
                ⛽ Consumo
              </span>
              <span style="font-family: monospace; font-size: 11px; font-weight: 700; color: #67e8f9;">
                ${telemetria.texto_consumo}
              </span>
            </div>

            <div style="background: rgba(15, 23, 42, 0.7); padding: 5px 6px; border-radius: 6px; border: 1px solid rgba(245, 158, 11, 0.2);">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
                <span style="color: #f59e0b; font-size: 9px; font-weight: 700; text-transform: uppercase;">🛢️ Tanque</span>
                <span style="color: #ffffff; font-size: 10px; font-weight: 700; font-family: monospace;">${telemetria.nivel_tanque_pct}%</span>
              </div>
              <div style="width: 100%; height: 4px; background: #334155; border-radius: 9999px; overflow: hidden;">
                <div style="width: ${telemetria.nivel_tanque_pct}%; height: 100%; background: ${corTanque}; border-radius: 9999px;"></div>
              </div>
            </div>
          </div>

          <!-- Métricas de ECU & Saúde do Motor -->
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; font-size: 11px;">
            <div style="background: rgba(31, 41, 55, 0.6); padding: 5px 6px; border-radius: 6px;">
              <span style="color: #94a3b8; font-size: 9px; display: block;">Velocidade:</span>
              <strong style="color: #ffffff; font-size: 12px; font-family: monospace;">${veiculo.ultima_velocidade} km/h</strong>
            </div>

            <div style="background: rgba(31, 41, 55, 0.6); padding: 5px 6px; border-radius: 6px; border: 1px solid ${corTemp}30;">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="color: #94a3b8; font-size: 9px;">Temp. Motor:</span>
                <span style="font-size: 8px; font-weight: 700; color: ${corTemp}; background: ${bgTemp}; padding: 1px 4px; border-radius: 3px;">${labelTemp}</span>
              </div>
              <strong style="color: ${corTemp}; font-size: 12px; font-family: monospace;">${telemetria.temperatura_motor} °C</strong>
            </div>

            <div style="background: rgba(31, 41, 55, 0.6); padding: 5px 6px; border-radius: 6px;">
              <span style="color: #94a3b8; font-size: 9px; display: block;">Bateria / Alternador:</span>
              <strong style="color: #ffffff; font-size: 12px; font-family: monospace;">${telemetria.tensao_v.toFixed(1)} V</strong>
            </div>

            <div style="background: rgba(31, 41, 55, 0.6); padding: 5px 6px; border-radius: 6px;">
              <span style="color: #94a3b8; font-size: 9px; display: block;">RPM:</span>
              <strong style="color: #ffffff; font-size: 12px; font-family: monospace;">${telemetria.rpm} rpm</strong>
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
      });

      markersGroup.addLayer(marker);
    });
  }, [veiculos, alertas, veiculoSelecionadoId]);

  // Se um veículo for selecionado, centraliza suavemente nele
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !veiculoSelecionadoId) return;

    const veiculo = veiculos.find(v => String(v.id) === String(veiculoSelecionadoId));
    if (veiculo) {
      map.flyTo([veiculo.ultima_latitude, veiculo.ultima_longitude], Math.max(map.getZoom(), 13), {
        animate: true,
        duration: 1.2
      });
    }
  }, [veiculoSelecionadoId]);

  return (
    <div className="relative w-full h-full min-h-[380px] rounded-2xl overflow-hidden border border-slate-800 shadow-2xl">
      <div ref={mapContainerRef} className="w-full h-full z-0" />
    </div>
  );
};
