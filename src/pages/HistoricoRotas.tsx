import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import * as L from 'leaflet';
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
  ShieldAlert,
  FileText,
  Printer,
  Landmark,
  User,
  AlertCircle,
  Fuel,
  Coins
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { HistoricoPosicao, RelatorioSessao, MetricasConsolidadasViagem, STATUS_ROTULOS } from '../types';
import { supabaseApi } from '../services/supabaseApi';
import { calcularDistanciaMetros } from '../services/gpsTrackerService';
import { RouteMatchingService, RouteSegment, formatarNumeroSeguro, extrairDataSegura } from '../services/routeMatchingService';
import { SnapToRoadService } from '../services/snapToRoadService';
import { formatarDistanciaDisplay, formatarDistanciaLegivel, obterPartesDistanciaLegivel } from '../utils/formatters';
import { ModalDossiePDF } from '../components/ModalDossiePDF';
import { calcularResumoConsolidadoCorrida, filtrarPontosDaCorrida, calcularDistanciaCanonicaKm } from '../utils/telemetryCalculations';
import { supabase, isSupabaseConfigured, buscarTodosPontosPaginadosSupabase } from '../services/supabaseClient';

// ============================================================================
// PARADAS / OCIOSIDADE
// ============================================================================
const RAIO_PARADA_METROS = 25;
const PARADA_MIN_MS = 3 * 60000;
const VEL_PARADO_KMH = 2;
const LIMITE_VELOCIDADE_KMH = 60;
const TEMP_CRITICA_C = 105;

const safeSplitLocal = (val: any, delimiter: string = ' '): string[] => {
  if (val === null || val === undefined) return [];
  const str = typeof val === 'string' ? val : String(val);
  return str.split(delimiter);
};

export function formatarDataHoraLocal(isoOuUtcString: string | undefined): { dataFormatada: string; horaFormatada: string; dataIsoLocal: string } {
  if (!isoOuUtcString) return { dataFormatada: '--/--/----', horaFormatada: '--:--', dataIsoLocal: '' };
  
  // Trata string no formato "YYYY-MM-DD HH:mm:ss" ou ISO
  const normalizada = isoOuUtcString.includes('T') ? isoOuUtcString : isoOuUtcString.replace(' ', 'T') + 'Z';
  const d = new Date(normalizada);
  if (isNaN(d.getTime())) {
    return { dataFormatada: isoOuUtcString.substring(0, 10), horaFormatada: isoOuUtcString.substring(11, 16), dataIsoLocal: isoOuUtcString.substring(0, 10) };
  }

  // Extração no fuso horário do navegador / local do usuário (ou America/Cuiaba UTC-4)
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const ano = d.getFullYear();
  const hora = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const seg = String(d.getSeconds()).padStart(2, '0');

  return {
    dataFormatada: `${dia}/${mes}/${ano}`,
    horaFormatada: `${hora}:${min}:${seg}`,
    dataIsoLocal: `${ano}-${mes}-${dia}`
  };
}

const extrairHoraSegura = (val: any): string => {
  if (!val) return '00:00';
  const { horaFormatada } = formatarDataHoraLocal(String(val));
  return horaFormatada.length >= 5 ? horaFormatada.substring(0, 5) : '00:00';
};

interface ParadaDetectada {
  id: string;
  inicioMs: number;
  fimMs: number;
  duracaoMin: number;
  lat: number;
  lng: number;
  idxInicio: number;
  idxFim: number;
  tipo: 'partida' | 'intermediaria' | 'destino';
  numero: number | null;
}

/** Interpreta datas (SQLite 'YYYY-MM-DD HH:MM:SS' em UTC) e ISO 8601. */
function parseTs(raw?: any): number {
  if (!raw) return NaN;
  const s = String(raw).trim();
  try {
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) {
      return new Date(s.replace(' ', 'T') + 'Z').getTime();
    }
    const val = new Date(s).getTime();
    return isNaN(val) ? NaN : val;
  } catch {
    return NaN;
  }
}

const chaveCoord = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;

/**
 * Deduplica e ordena pontos do histórico estritamente por capturado_em ascendente.
 * Elimina duplicatas de batch (mesmo segundo e coordenada), descarta timestamps repetidos/regressivos
 * e filtra oscilações de parada e saltos irreais (> 180 km/h) para evitar zigue-zague ponto-a-ponto.
 */
export function deduplicarPontosHistorico(pontos: HistoricoPosicao[]): HistoricoPosicao[] {
  if (!Array.isArray(pontos) || pontos.length <= 1) return pontos || [];

  const mapa = new Map<string, HistoricoPosicao>();

  for (const p of pontos) {
    const lat = Number(p.latitude);
    const lng = Number(p.longitude);
    if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) continue;

    const ts = parseTs(p.capturado_em || p.data_hora_gps || p.data_hora || (p as any).data_hora_servidor);
    const seg = !isNaN(ts) ? Math.floor(ts / 1000) : 0;
    const sess = String(p.sessao_id || '');
    const chave = `${sess}_${seg}_${lat.toFixed(5)}_${lng.toFixed(5)}`;

    const existente = mapa.get(chave);
    if (!existente) {
      mapa.set(chave, p);
      continue;
    }

    // Critério de prioridade: registro com odômetro válido / maior que zero
    const odoExistente = Number(existente.odometro || 0);
    const odoNovo = Number(p.odometro || 0);

    const pesoExistente = (odoExistente > 0 ? 3 : 0) +
      (existente.precisao_gps && existente.precisao_gps > 0 ? 1 : 0) +
      (existente.tensao_bateria && existente.tensao_bateria > 0 ? 1 : 0) +
      (existente.temperatura_motor && existente.temperatura_motor > 0 ? 1 : 0);

    const pesoNovo = (odoNovo > 0 ? 3 : 0) +
      (p.precisao_gps && p.precisao_gps > 0 ? 1 : 0) +
      (p.tensao_bateria && p.tensao_bateria > 0 ? 1 : 0) +
      (p.temperatura_motor && p.temperatura_motor > 0 ? 1 : 0);

    if (pesoNovo > pesoExistente) {
      mapa.set(chave, p);
    }
  }

  // Ordena estritamente por capturado_em ascendente (nunca por ID)
  const ordenados = Array.from(mapa.values()).sort((a, b) => {
    const tA = parseTs(a.capturado_em || a.data_hora_gps || a.data_hora || (a as any).data_hora_servidor) || 0;
    const tB = parseTs(b.capturado_em || b.data_hora_gps || b.data_hora || (b as any).data_hora_servidor) || 0;
    return tA - tB;
  });

  // Filtro anti-zigue-zague: descarta timestamps regressivos, oscilações estacionárias e saltos irreais (> 180 km/h)
  const filtrados: HistoricoPosicao[] = [];
  let ultTs = -1;
  let ultValido: HistoricoPosicao | null = null;

  for (let i = 0; i < ordenados.length; i++) {
    const p = ordenados[i];
    const ts = parseTs(p.capturado_em || p.data_hora_gps || p.data_hora || (p as any).data_hora_servidor);
    if (isNaN(ts)) continue;

    // Descarta timestamps regressivos ou repetidos
    if (ts <= ultTs) continue;

    if (ultValido) {
      const lat1 = Number(ultValido.latitude);
      const lng1 = Number(ultValido.longitude);
      const lat2 = Number(p.latitude);
      const lng2 = Number(p.longitude);

      if (!isNaN(lat1) && !isNaN(lng1) && !isNaN(lat2) && !isNaN(lng2)) {
        const dMetros = calcularDistanciaMetros(lat1, lng1, lat2, lng2);
        const dtSeg = (ts - ultTs) / 1000;

        // Se o salto temporal for de até 120s e a velocidade implícita exceder 180 km/h (50 m/s), descarta ruído/intercalação de lote
        if (dtSeg > 0 && dtSeg <= 120 && (dMetros / dtSeg) > 50) {
          continue;
        }

        // Preserva o último ponto de cada corrida/sessão quando houve passagem real de tempo (>= 5s),
        // garantindo horário real de encerramento mesmo com a viatura parada na chegada.
        const prox = i + 1 < ordenados.length ? ordenados[i + 1] : null;
        const proxTs = prox ? parseTs(prox.capturado_em || prox.data_hora_gps || prox.data_hora || (prox as any).data_hora_servidor) : NaN;
        const ehFimDeCorrida =
          !prox ||
          String(prox.sessao_id || '') !== String(p.sessao_id || '') ||
          (!isNaN(proxTs) && proxTs - ts > 5 * 60000);

        // Se a distância for idêntica/oscilação mínima em veículo parado (< 1.5m), ignora ponto intermediário repetido
        if (dMetros < 1.5 && (Number(p.velocidade) || 0) < 2.0 && (Number(ultValido.velocidade) || 0) < 2.0 && !(ehFimDeCorrida && dtSeg >= 5)) {
          continue;
        }
      }
    }

    filtrados.push(p);
    ultTs = ts;
    ultValido = p;
  }

  return filtrados;
}

function fmtDuracao(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}min` : `${m} min`;
}

function fmtDataHora(ms: number): string {
  if (isNaN(ms)) return '\u2014';
  return new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
}

function fmtHora(ms: number): string {
  if (isNaN(ms)) return '\u2014';
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/**
 * Identifica paradas: sequência de pontos com velocidade abaixo da velocidade de corte dentro do raio da parada
 * por pelo menos o tempo mínimo parametrizado. Também considera lacunas entre pontos consecutivos no mesmo raio
 * (o PWA não grava histórico com o carro parado, então a parada aparece como um intervalo sem pontos).
 */
function detectarParadas(
  pontos: HistoricoPosicao[],
  raioMetros: number = 25,
  tempoMinMs: number = 180000,
  velCorteKmh: number = 2.0
): ParadaDetectada[] {
  if (!Array.isArray(pontos) || pontos.length < 2) return [];

  // Ordenação cronológica estrita por data_hora_gps ASC e id ASC (BUILD-145)
  const pontosOrdenados = [...pontos].sort((a, b) => {
    const tA = parseTs(a?.data_hora_gps || a?.data_hora || (a as any)?.data_hora_servidor);
    const tB = parseTs(b?.data_hora_gps || b?.data_hora || (b as any)?.data_hora_servidor);
    if (!isNaN(tA) && !isNaN(tB) && tA !== tB) {
      return tA - tB;
    }
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });

  const n = pontosOrdenados.length;
  const t = pontosOrdenados.map(p => {
    const raw = p?.data_hora_gps || p?.data_hora || (p as any)?.data_hora_servidor;
    return parseTs(raw);
  });
  const lat = pontosOrdenados.map(p => Number(p?.latitude) || 0);
  const lng = pontosOrdenados.map(p => Number(p?.longitude) || 0);
  const dist = (a: number, b: number) => calcularDistanciaMetros(lat[a], lng[a], lat[b], lng[b]);

  // Calcula velocidade efetiva de cada ponto com fallback (delta_distancia / delta_tempo) quando velocidade == 0
  const velEfetiva = pontosOrdenados.map((p, idx) => {
    const vReg = Number(p.velocidade) || 0;
    if (vReg >= velCorteKmh) return vReg;
    let vEst = vReg;
    if (idx > 0 && !isNaN(t[idx]) && !isNaN(t[idx - 1]) && t[idx] > t[idx - 1]) {
      const dtSec = (t[idx] - t[idx - 1]) / 1000;
      vEst = Math.max(vEst, RouteMatchingService.estimarVelocidadeTrechoKmh(vReg, dist(idx - 1, idx), dtSec));
    }
    if (idx + 1 < n && !isNaN(t[idx + 1]) && !isNaN(t[idx]) && t[idx + 1] > t[idx]) {
      const dtSec = (t[idx + 1] - t[idx]) / 1000;
      vEst = Math.max(vEst, RouteMatchingService.estimarVelocidadeTrechoKmh(vReg, dist(idx, idx + 1), dtSec));
    }
    return vEst;
  });

  interface Cand { ini: number; fim: number; lat: number; lng: number; i0: number; i1: number }
  const cands: Cand[] = [];

  let i = 0;
  while (i < n) {
    if (!isNaN(t[i]) && velEfetiva[i] < velCorteKmh) {
      let j = i;
      while (
        j + 1 < n &&
        !isNaN(t[j + 1]) &&
        velEfetiva[j + 1] < velCorteKmh &&
        dist(i, j + 1) <= raioMetros
      ) j++;
      cands.push({ ini: t[i], fim: t[j], lat: lat[i], lng: lng[i], i0: i, i1: j });
      i = j + 1;
    } else {
      i++;
    }
  }

  for (let k = 0; k < n - 1; k++) {
    const dt = t[k + 1] - t[k];
    if (!isNaN(dt) && dt >= tempoMinMs && dist(k, k + 1) <= raioMetros) {
      cands.push({ ini: t[k], fim: t[k + 1], lat: lat[k], lng: lng[k], i0: k, i1: k + 1 });
    }
  }

  cands.sort((a, b) => a.ini - b.ini);
  const merged: Cand[] = [];
  for (const c of cands) {
    const ult = merged[merged.length - 1];
    if (
      ult &&
      c.ini <= ult.fim + 1000 &&
      calcularDistanciaMetros(ult.lat, ult.lng, c.lat, c.lng) <= raioMetros
    ) {
      ult.fim = Math.max(ult.fim, c.fim);
      ult.i1 = Math.max(ult.i1, c.i1);
    } else {
      merged.push({ ...c });
    }
  }

  let numero = 0;
  return merged
    .filter(c => c.fim - c.ini >= tempoMinMs)
    .map(c => {
      const tipo: ParadaDetectada['tipo'] =
        c.i0 === 0 ? 'partida' : c.i1 === n - 1 ? 'destino' : 'intermediaria';
      return {
        id: `${c.i0}-${c.i1}`,
        inicioMs: c.ini,
        fimMs: c.fim,
        duracaoMin: (c.fim - c.ini) / 60000,
        lat: c.lat,
        lng: c.lng,
        idxInicio: c.i0,
        idxFim: c.i1,
        tipo,
        numero: tipo === 'intermediaria' ? ++numero : null
      };
    });
}

/** Geocodificação reversa (Nominatim) para nome de rua. Em falha, devolve a coordenada fixada. */
async function resolverNomeRua(lat: number, lng: number): Promise<string> {
  if (!lat || !lng || isNaN(lat) || isNaN(lng)) return 'Localização não identificada';
  try {
    // Obs.: navegadores não permitem definir o cabeçalho User-Agent via fetch (é ignorado); Accept-Language é enviado.
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9' } }
    );
    if (res.ok) {
      const data = await res.json();
      if (data?.address) {
        const rua = data.address.road || data.address.street || data.address.suburb || '';
        const num = data.address.house_number ? `, nº ${data.address.house_number}` : '';
        const bairro = data.address.suburb || data.address.neighbourhood || '';
        if (rua) return `${rua}${num}${bairro ? ` - ${bairro}` : ''}`;
      }
      if (data?.display_name) {
        return safeSplitLocal(data.display_name, ',').slice(0, 3).join(',');
      }
    }
  } catch (e) {
    console.warn('Falha na geocodificação reversa do relatório:', e);
  }
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

const pareceCoordenada = (txt?: string | null) => !!txt && /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(txt.trim());

/** Prefere nome de rua resolvido; depois o nome gravado na sessão; por fim a coordenada. */
function escolherRotulo(resolvido?: string, nomeSessao?: string | null, fallback = '—'): string {
  if (resolvido && !pareceCoordenada(resolvido)) return resolvido;
  if (nomeSessao && !pareceCoordenada(nomeSessao)) return nomeSessao;
  return resolvido || nomeSessao || fallback;
}

/** Marca e modelo sem duplicar (ex.: marca "FIAT" e modelo "FIAT STRADA" -> "FIAT STRADA"). */
function montarModelo(marca?: string | null, modelo?: string | null): string {
  const ma = (marca || '').trim();
  const mo = (modelo || '').trim();
  if (!ma) return mo || '—';
  if (!mo) return ma;
  return mo.toLowerCase().startsWith(ma.toLowerCase()) ? mo : `${ma} ${mo}`;
}

/**
 * Estimativa de tempo ocioso (min): intervalos entre pontos consecutivos dentro de 25 m em que o carro
 * ficou lento (< 2 km/h) ou sem registrar pontos por 1 min ou mais (o PWA não grava parado).
 */
function estimarOciosidadeMin(pontos: HistoricoPosicao[]): number {
  let ms = 0;
  for (let k = 0; k < pontos.length - 1; k++) {
    const a = pontos[k];
    const b = pontos[k + 1];
    const dt = parseTs(b.data_hora_gps || b.data_hora) - parseTs(a.data_hora_gps || a.data_hora);
    if (isNaN(dt) || dt <= 0) continue;
    const d = calcularDistanciaMetros(Number(a.latitude), Number(a.longitude), Number(b.latitude), Number(b.longitude));
    const velBase = Math.max(Number(a.velocidade) || 0, Number(b.velocidade) || 0);
    const velTrecho = RouteMatchingService.estimarVelocidadeTrechoKmh(velBase, d, dt / 1000);
    const lento = velTrecho < VEL_PARADO_KMH;
    if (d <= RAIO_PARADA_METROS && (lento || dt >= 60000)) ms += dt;
  }
  return ms / 60000;
}

// ============================================================================
// DOSSIÊ DE BORDO (modelo A4 para impressão / PDF)
// ============================================================================
export interface DossieDadosDia {
  dataYmd: string;
  dataExtenso: string;
  diaNumero: number;
  totalDias: number;
  tenantNome: string;
  tenantLogo?: string | null;
  emitidoEm: string;
  emitidoPor: string;
  sessaoRef: string;
  origem: string;
  destino: string;
  coordInicio?: string;
  coordFim?: string;
  motorista: { nome: string; cpf: string; cnh: string; lotacao: string; foto?: string | null };
  viatura: { placa: string; modelo: string; ano: string; chassi: string; orgao: string; foto?: string | null; tipoCombustivel?: string | null };
  inicio: string;
  fim: string;
  duracaoTotalMin?: number;
  duracaoRealTexto?: string;
  distanciaKm: number;
  transitoMin: number;
  paradoMin: number;
  vMax: number;
  litrosConsumidos?: number;
  custoTotalEstimado?: number;
  consumoMedioKml?: number;
  precoCombustivelAtual?: number;
  litrosFinais?: number;
  mediaKmLFinal?: number;
  tipoApuracao?: string;
  custoTotalCorrida?: number;
  precoLitro?: number;
  metricasConsolidadas?: MetricasConsolidadasViagem;
  ecu: {
    disponivel: boolean;
    origemCelular: boolean;
    tempMax: number | null;
    rpmMax: number | null;
    rpmMedio?: number | null;
    tensaoMin: number | null;
    tensaoMedia?: number | null;
    nivelCombustivel?: number | null;
    mafMedio?: number | null;
    superaquecimento: boolean;
  };
  historico: HistoricoPosicao[];
  segmentosRota?: RouteSegment[];
  coordenadasTrajeto?: [number, number][];
  paradas: (ParadaDetectada & { endereco: string })[];
  tempoMinParadaMin?: number;
  raioParadaMetros?: number;
  velocidadeParadoKmh?: number;
}

export const CSS_IMPRESSAO = `
  .folha-dossie-dia {
    width: 190mm;
    margin: 0 auto;
    background: #ffffff;
    page-break-after: always;
    break-after: page;
    min-height: 275mm;
    box-sizing: border-box;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .folha-dossie-dia:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  @media print {
    @page { size: A4; margin: 10mm; }
    html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
    body > *:not(#dossie-portal) { display: none !important; }
    #dossie-portal { position: static !important; inset: auto !important; overflow: visible !important; background: #fff !important; padding: 0 !important; display: block !important; }
    .folha-dossie-dia { box-shadow: none !important; margin: 0 !important; width: 100% !important; min-height: 0 !important; }
    .no-print { display: none !important; }
    .dossie-bloco { break-inside: avoid; page-break-inside: avoid; }
    tr { break-inside: avoid; page-break-inside: avoid; }
  }
`;

export const FolhaDossieDia: React.FC<{ dia: DossieDadosDia }> = ({ dia }) => {
  const mapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mapRef.current || typeof window === 'undefined' || !L || !L.map) return;
    const map = L.map(mapRef.current, { zoomControl: false, attributionControl: false, scrollWheelZoom: false });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19
    }).addTo(map);

    const getIconeStatusDossie = (texto: string, cor: string) => L.divIcon({
      className: 'marker-badge-trajeto',
      html: `<div style="background:${cor};color:#fff;padding:4px 10px;border-radius:9999px;border:2px solid #fff;font-weight:800;font-size:11px;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.45);text-transform:uppercase;">${texto}</div>`,
      iconSize: [80, 26],
      iconAnchor: [40, 13]
    });

    const getIconeParadoDossie = (num: number) => L.divIcon({
      className: 'marker-parado-badge',
      html: `<div style="background:#facc15;color:#422006;padding:3px 8px;border-radius:9999px;border:2px solid #fff;font-weight:900;font-size:10px;white-space:nowrap;box-shadow:0 4px 10px rgba(0,0,0,0.4);text-transform:uppercase;">Parado ${num}</div>`,
      iconSize: [75, 24],
      iconAnchor: [37, 12]
    });

    const extrairCoordTexto = (txt?: string): [number, number] | null => {
      if (!txt || typeof txt !== 'string') return null;
      const m = txt.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
      if (!m) return null;
      const la = Number(m[1]);
      const lo = Number(m[2]);
      if (isNaN(la) || isNaN(lo) || (la === 0 && lo === 0) || Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
      return [la, lo];
    };

    const pontosHistoricoValidos = RouteMatchingService.extrairPontosValidosTrajeto(dia.historico || []);
    let coordsHistoricoValidas: [number, number][] = pontosHistoricoValidos
      .map(p => [Number(p.latitude), Number(p.longitude)] as [number, number])
      .filter(c => !isNaN(c[0]) && !isNaN(c[1]) && (c[0] !== 0 || c[1] !== 0));

    // Fallback direto dos pontos brutos caso extrairPontosValidosTrajeto tenha descartado
    if (coordsHistoricoValidas.length === 0 && Array.isArray(dia.historico) && dia.historico.length > 0) {
      coordsHistoricoValidas = dia.historico
        .map(p => [Number(p?.latitude), Number(p?.longitude)] as [number, number])
        .filter(c => !isNaN(c[0]) && !isNaN(c[1]) && (c[0] !== 0 || c[1] !== 0));
    }

    const coordsTrajetoValidas: [number, number][] = Array.isArray(dia.coordenadasTrajeto)
      ? dia.coordenadasTrajeto.filter(
          (c: any) => Array.isArray(c) && c.length >= 2 && !isNaN(Number(c[0])) && !isNaN(Number(c[1])) && (Number(c[0]) !== 0 || Number(c[1]) !== 0)
        ) as [number, number][]
      : [];

    if (coordsHistoricoValidas.length === 0 && coordsTrajetoValidas.length > 0) {
      coordsHistoricoValidas = [...coordsTrajetoValidas];
    }

    // Fallback final via coordenadas de origem/destino caso o histórico não tenha pontos
    if (coordsHistoricoValidas.length === 0) {
      const cIni = extrairCoordTexto(dia.coordInicio) || extrairCoordTexto(dia.origem);
      const cFim = extrairCoordTexto(dia.coordFim) || extrairCoordTexto(dia.destino);
      if (cIni) coordsHistoricoValidas.push(cIni);
      if (cFim && (!cIni || calcularDistanciaMetros(cIni[0], cIni[1], cFim[0], cFim[1]) > 1)) {
        coordsHistoricoValidas.push(cFim);
      }
    }

    const pontoInicioValido = coordsHistoricoValidas[0] || coordsTrajetoValidas[0] || null;
    const pontoFimValido = coordsHistoricoValidas.length >= 2
      ? coordsHistoricoValidas[coordsHistoricoValidas.length - 1]
      : (coordsTrajetoValidas.length >= 2 ? coordsTrajetoValidas[coordsTrajetoValidas.length - 1] : null);

    const todasCoordsMapa: [number, number][] = [];
    const segmentosDossie = Array.isArray(dia.segmentosRota) ? dia.segmentosRota : [];
    const segmentosLimpos: { tipo: string; coordenadas: [number, number][] }[] = [];

    if (segmentosDossie.length > 0) {
      segmentosDossie.forEach(seg => {
        let coordsSeg = (seg?.coordenadas || []).filter(
          (c: any) => Array.isArray(c) && c.length >= 2 && !isNaN(Number(c[0])) && !isNaN(Number(c[1])) && (Number(c[0]) !== 0 || Number(c[1]) !== 0)
        ) as [number, number][];
        if (coordsSeg.length < 2) return;

        if (seg.tipo !== 'rua') {
          try {
            const suav = SnapToRoadService.densificarESuavizar(
              coordsSeg.map(c => ({ lat: c[0], lng: c[1] })),
              16,
              5
            );
            if (suav && suav.length >= 2) {
              coordsSeg = suav.map(p => [p.lat, p.lng] as [number, number]);
            }
          } catch {}
        }

        segmentosLimpos.push({ tipo: seg.tipo, coordenadas: coordsSeg });
      });
    }

    // Ancora a primeira e última extremidade da polilinha nas coordenadas válidas exatas de Início e Fim
    if (segmentosLimpos.length > 0) {
      if (pontoInicioValido) {
        const prim = segmentosLimpos[0].coordenadas[0];
        const gapIni = calcularDistanciaMetros(pontoInicioValido[0], pontoInicioValido[1], prim[0], prim[1]);
        if (gapIni > 2 && gapIni <= 250) {
          segmentosLimpos[0].coordenadas = [pontoInicioValido, ...segmentosLimpos[0].coordenadas];
        }
      }
      if (pontoFimValido) {
        const ultSeg = segmentosLimpos[segmentosLimpos.length - 1];
        const ult = ultSeg.coordenadas[ultSeg.coordenadas.length - 1];
        const gapFim = calcularDistanciaMetros(pontoFimValido[0], pontoFimValido[1], ult[0], ult[1]);
        if (gapFim > 2 && gapFim <= 250) {
          ultSeg.coordenadas = [...ultSeg.coordenadas, pontoFimValido];
        }
      }

      segmentosLimpos.forEach(seg => {
        if (seg.tipo === 'rua') {
          L.polyline(seg.coordenadas, {
            color: '#38bdf8',
            weight: 7,
            opacity: 0.35,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(map);
          L.polyline(seg.coordenadas, {
            color: '#0369a1',
            weight: 4.5,
            opacity: 0.95,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(map);
        } else {
          L.polyline(seg.coordenadas, {
            color: '#f59e0b',
            weight: 4,
            opacity: 0.92,
            dashArray: '6, 8',
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(map);
        }

        seg.coordenadas.forEach(c => todasCoordsMapa.push(c));
      });
    }

    if (todasCoordsMapa.length < 2) {
      const coordsBase = coordsTrajetoValidas.length >= 2
        ? coordsTrajetoValidas
        : coordsHistoricoValidas;

      if (coordsBase.length >= 2) {
        let coordsRender = [...coordsBase];
        if (coordsTrajetoValidas.length < 2) {
          try {
            const suav = SnapToRoadService.densificarESuavizar(
              coordsBase.map(c => ({ lat: c[0], lng: c[1] })),
              16,
              5
            );
            if (suav && suav.length >= 2) {
              coordsRender = suav.map(p => [p.lat, p.lng] as [number, number]);
            }
          } catch {}
        }

        if (pontoInicioValido) {
          const gapIni = calcularDistanciaMetros(pontoInicioValido[0], pontoInicioValido[1], coordsRender[0][0], coordsRender[0][1]);
          if (gapIni > 2 && gapIni <= 250) coordsRender = [pontoInicioValido, ...coordsRender];
        }
        if (pontoFimValido) {
          const ult = coordsRender[coordsRender.length - 1];
          const gapFim = calcularDistanciaMetros(pontoFimValido[0], pontoFimValido[1], ult[0], ult[1]);
          if (gapFim > 2 && gapFim <= 250) coordsRender = [...coordsRender, pontoFimValido];
        }

        L.polyline(coordsRender, {
          color: '#38bdf8',
          weight: 7,
          opacity: 0.35,
          lineCap: 'round',
          lineJoin: 'round'
        }).addTo(map);
        L.polyline(coordsRender, {
          color: '#0369a1',
          weight: 4.5,
          opacity: 0.95,
          lineCap: 'round',
          lineJoin: 'round'
        }).addTo(map);
        coordsRender.forEach(c => todasCoordsMapa.push(c));
      }
    }

    const pontoInicioMarcador = pontoInicioValido || todasCoordsMapa[0] || null;
    const pontoFimMarcador = pontoFimValido
      || (todasCoordsMapa.length >= 2 ? todasCoordsMapa[todasCoordsMapa.length - 1] : null);
    const distanciaEntrePontasM = (pontoInicioMarcador && pontoFimMarcador)
      ? calcularDistanciaMetros(pontoInicioMarcador[0], pontoInicioMarcador[1], pontoFimMarcador[0], pontoFimMarcador[1])
      : 0;

    if (pontoInicioMarcador) {
      // Corrida de 1 ponto ou estacionária no mesmo local: destaca com raio local e marcador de posição
      if (!pontoFimMarcador || distanciaEntrePontasM < 5) {
        L.circle(pontoInicioMarcador, {
          radius: 55,
          color: '#0284c7',
          fillColor: '#38bdf8',
          fillOpacity: 0.16,
          weight: 1.5
        }).addTo(map);
        L.circleMarker(pontoInicioMarcador, {
          radius: 7,
          color: '#FFFFFF',
          fillColor: '#10B981',
          weight: 2.5,
          fillOpacity: 1
        }).bindPopup('Posição / Partida e Chegada').addTo(map);
      } else {
        L.circleMarker(pontoInicioMarcador, {
          radius: 6,
          color: '#FFFFFF',
          fillColor: '#10B981',
          weight: 2,
          fillOpacity: 1
        }).bindPopup('Início da Corrida').addTo(map);

        L.circleMarker(pontoFimMarcador, {
          radius: 6,
          color: '#FFFFFF',
          fillColor: '#EF4444',
          weight: 2,
          fillOpacity: 1
        }).bindPopup('Fim da Corrida').addTo(map);
      }
    }
    dia.paradas
      .filter(p => {
        if (p.numero === null) return false;
        // Se a parada ocorreu com motor ligado (ignicao: true e rpm > 0), não plota no Modo B
        const ptParada = dia.historico.find(pt => Math.abs(Number(pt.latitude) - p.lat) < 0.0005 && Math.abs(Number(pt.longitude) - p.lng) < 0.0005);
        if (ptParada && Boolean(ptParada.ignicao) && Number(ptParada.rpm || 0) > 0) {
          return false;
        }
        return true;
      })
      .forEach(p => {
        const iconeParado = getIconeParadoDossie(p.numero as number);
        if (iconeParado) L.marker([p.lat, p.lng], { icon: iconeParado }).addTo(map);
      });

    const coordsEnquadramento: [number, number][] =
      todasCoordsMapa.length > 0
        ? todasCoordsMapa
        : (coordsTrajetoValidas.length > 0
            ? coordsTrajetoValidas
            : (coordsHistoricoValidas.length > 0
                ? coordsHistoricoValidas
                : (pontoInicioMarcador ? [pontoInicioMarcador] : [])));

    const enquadrar = () => {
      if (!map) return;
      map.invalidateSize();
      if (coordsEnquadramento.length === 1) {
        // Zoom local nítido para corridas de 1 ponto (evita cair no zoom global do Brasil/América do Sul)
        map.setView(coordsEnquadramento[0], 16, { animate: false });
      } else if (coordsEnquadramento.length >= 2) {
        const bounds = L.latLngBounds(coordsEnquadramento);
        const spanMetros = bounds.getNorthEast().distanceTo(bounds.getSouthWest());
        if (!isFinite(spanMetros) || spanMetros < 40) {
          map.setView(bounds.getCenter(), 16, { animate: false });
        } else {
          map.fitBounds(bounds, { padding: [28, 28], maxZoom: 17, animate: false });
        }
      } else {
        map.setView([-15.5492, -55.1654], 13, { animate: false });
      }
    };
    enquadrar();
    let montado = true;
    const t1 = setTimeout(() => {
      if (montado) enquadrar();
    }, 150);
    const t2 = setTimeout(() => {
      if (montado) enquadrar();
    }, 500);
    window.addEventListener('beforeprint', enquadrar);
    return () => {
      montado = false;
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener('beforeprint', enquadrar);
      map.remove();
    };
  }, [dia.historico, dia.segmentosRota, dia.coordenadasTrajeto, dia.paradas, dia.coordInicio, dia.coordFim, dia.origem, dia.destino]);

  const cardCls = 'dossie-bloco border border-slate-300 rounded-xl p-3';
  const tituloSecao = 'text-[11px] font-black uppercase tracking-wider text-slate-700 border-b border-slate-300 pb-1 mb-2';
  const distExibir = Number(dia?.distanciaKm || dia?.metricasConsolidadas?.distanciaKm || 0);
  const vMaxExibir = Math.round(Number(dia?.vMax || dia?.metricasConsolidadas?.velocidadeMaximaKmH || 0));
  const velAlta = vMaxExibir > LIMITE_VELOCIDADE_KMH;

  return (
    <div className="folha-dossie-dia text-slate-900 shadow-2xl mb-8 print:mb-0 print:shadow-none" style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}>
      <div className="p-6 space-y-4">
        {/* 1. Cabeçalho oficial */}
        <header className="dossie-bloco flex items-center gap-4 border-b-2 border-slate-800 pb-3">
          {dia.tenantLogo ? (
            <img src={dia.tenantLogo} alt="Brasão / Logo" className="w-16 h-16 object-contain" />
          ) : (
            <div className="w-16 h-16 rounded-xl bg-slate-100 border border-slate-300 flex items-center justify-center">
              <Landmark className="w-8 h-8 text-slate-600" />
            </div>
          )}
          <div className="flex-1">
            <div className="text-[11px] font-bold uppercase text-slate-600">{dia.tenantNome}</div>
            <h1 className="text-lg font-black leading-tight text-slate-900">Dossiê Operacional de Bordo &amp; Auditoria</h1>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-[10px] font-bold text-sky-800 bg-sky-100 px-2 py-0.5 rounded">
                Corrida {dia.diaNumero} de {Math.max(1, dia.totalDias - 1)} • {dia.dataExtenso}
              </span>
              <span className="text-[10px] text-slate-500">• Ref: {dia.sessaoRef}</span>
            </div>
          </div>
          <div className="text-right text-[10px] text-slate-600 leading-snug">
            <div><b>Emissão:</b> {dia.emitidoEm}</div>
            <div><b>Emitido por:</b> {dia.emitidoPor}</div>
            <div><b>Folha:</b> {dia.diaNumero} / {dia.totalDias}</div>
          </div>
        </header>

        {/* 2. Cards dos ativos */}
        <section className="grid grid-cols-2 gap-3">
          <div className={`${cardCls} flex items-center gap-3`}>
            {dia.motorista.foto ? (
              <img src={dia.motorista.foto} alt="Condutor" className="w-20 h-20 rounded-full object-cover border-4 border-emerald-500 flex-shrink-0" />
            ) : (
              <div className="w-20 h-20 rounded-full border-4 border-emerald-500 bg-slate-100 flex items-center justify-center flex-shrink-0">
                <User className="w-9 h-9 text-slate-400" />
              </div>
            )}
            <div className="text-[11px] leading-snug min-w-0">
              <div className="text-[9px] font-black uppercase text-emerald-700">Condutor Designado</div>
              <div className="text-sm font-black truncate">{dia.motorista.nome}</div>
              <div><b>CPF:</b> {dia.motorista.cpf}</div>
              <div><b>CNH:</b> {dia.motorista.cnh}</div>
              <div><b>Lotação:</b> {dia.motorista.lotacao}</div>
            </div>
          </div>
          <div className={`${cardCls} flex items-center gap-3`}>
            {dia.viatura.foto ? (
              <img src={dia.viatura.foto} alt="Viatura" className="w-28 h-20 rounded-lg object-cover border border-slate-300 flex-shrink-0" />
            ) : (
              <div className="w-28 h-20 rounded-lg border border-slate-300 bg-slate-100 flex items-center justify-center flex-shrink-0">
                <Truck className="w-9 h-9 text-slate-400" />
              </div>
            )}
            <div className="text-[11px] leading-snug min-w-0">
              <div className="text-[9px] font-black uppercase text-sky-700">Viatura</div>
              <div className="text-sm font-black font-mono">{dia.viatura.placa}</div>
              <div><b>Modelo:</b> {dia.viatura.modelo} ({dia.viatura.ano})</div>
              <div className="truncate"><b>Chassi:</b> {dia.viatura.chassi}</div>
              <div><b>Órgão:</b> {dia.viatura.orgao}</div>
            </div>
          </div>
        </section>

        {/* 3. Métricas consolidadas */}
        <section className="dossie-bloco">
          <div className="flex items-center justify-between border-b border-slate-300 pb-1 mb-2">
            <h2 className="text-[11px] font-black uppercase tracking-wider text-slate-700">
              Métricas Operacionais da Corrida ({dia.dataExtenso})
            </h2>
            <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-300">
              {dia.historico.length} pontos de telemetria
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <div className="border border-slate-300 rounded-lg p-2">
              <div className="text-[9px] uppercase text-slate-500 font-bold">Distância percorrida</div>
              <div className="text-base font-black">{formatarDistanciaLegivel(distExibir, 'km')}</div>
            </div>
            <div className="border border-slate-300 rounded-lg p-2">
              <div className="text-[9px] uppercase text-emerald-700 font-bold">Início (Partida)</div>
              <div className="font-bold font-mono text-[11px]">{dia.inicio}</div>
            </div>
            <div className="border border-slate-300 rounded-lg p-2">
              <div className="text-[9px] uppercase text-rose-700 font-bold">Fim (Chegada)</div>
              <div className="font-bold font-mono text-[11px]">{dia.fim}</div>
            </div>
            <div className="border border-slate-300 rounded-lg p-2">
              <div className="text-[9px] uppercase text-slate-500 font-bold">Tempo em trânsito</div>
              <div className="text-base font-black text-emerald-700">{fmtDuracao(dia.transitoMin)}</div>
            </div>
            <div className="border border-slate-300 rounded-lg p-2">
              <div className="text-[9px] uppercase text-slate-500 font-bold">Tempo ocioso / parado</div>
              <div className="text-base font-black text-amber-600">{fmtDuracao(dia.paradoMin)}</div>
            </div>
            <div className={`border rounded-lg p-2 ${velAlta ? 'border-red-500 bg-red-50' : 'border-slate-300'}`}>
              <div className="text-[9px] uppercase text-slate-500 font-bold">Velocidade máxima</div>
              <div className={`text-base font-black ${velAlta ? 'text-red-600' : ''}`}>{vMaxExibir} km/h</div>
              {velAlta && <div className="text-[9px] font-bold text-red-600">Acima de {LIMITE_VELOCIDADE_KMH} km/h</div>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[10px] mt-2">
            <div className="border border-emerald-200 bg-emerald-50/40 rounded-lg p-2">
              <div className="text-[9px] font-black uppercase text-emerald-800">Partida (Início) • {dia.inicio}</div>
              <div className="font-semibold text-slate-800 leading-snug mt-0.5">{dia.origem}</div>
              {dia.coordInicio && (
                <div className="text-[9px] font-mono text-slate-500 mt-0.5">Coord.: {dia.coordInicio}</div>
              )}
            </div>
            <div className="border border-rose-200 bg-rose-50/40 rounded-lg p-2">
              <div className="text-[9px] font-black uppercase text-rose-800">Chegada (Fim) • {dia.fim}</div>
              <div className="font-semibold text-slate-800 leading-snug mt-0.5">{dia.destino}</div>
              {dia.coordFim && (
                <div className="text-[9px] font-mono text-slate-500 mt-0.5">Coord.: {dia.coordFim}</div>
              )}
            </div>
          </div>

          {/* Combustível & Eficiência Operacional */}
          <div className="mt-2 border border-sky-300 bg-sky-50/60 rounded-lg p-2.5 text-[11px]">
            <div className="flex items-center justify-between text-[9px] uppercase font-bold text-sky-800 mb-1">
              <span>Combustível &amp; Auditoria Financeira</span>
              <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold ${
                dia.tipoApuracao === 'AUDITADO VIA ECU / OBD2' || dia.tipoApuracao === 'Telemetria Real (ECU OBD2)'
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  : 'bg-slate-200 text-slate-700'
              }`}>
                {dia.tipoApuracao === 'AUDITADO VIA ECU / OBD2' || dia.tipoApuracao === 'Telemetria Real (ECU OBD2)'
                  ? 'AUDITADO VIA ECU / OBD2'
                  : 'ESTIMATIVA TEÓRICA (GPS)'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-1">
              <div>
                <div className="text-[9px] text-slate-500 uppercase font-semibold">Consumo Total</div>
                <div className="text-sm font-black text-slate-800">
                  {formatarNumeroSeguro(dia?.litrosFinais ?? dia?.litrosConsumidos, 2, '0,00')} L
                </div>
              </div>
              <div>
                <div className="text-[9px] text-slate-500 uppercase font-semibold">Média Efetiva</div>
                <div className="text-sm font-black text-cyan-800">
                  {formatarNumeroSeguro(dia?.mediaKmLFinal ?? dia?.consumoMedioKml, 1, '11,5')} km/L
                </div>
              </div>
              <div>
                <div className="text-[9px] text-slate-500 uppercase font-semibold">Custo da Corrida</div>
                <div className="text-sm font-black text-emerald-700">
                  R$ {formatarNumeroSeguro(dia?.custoTotalCorrida ?? dia?.custoTotalEstimado, 2, '0,00')}
                </div>
              </div>
              <div>
                <div className="text-[9px] text-slate-500 uppercase font-semibold">
                  Preço do Litro {dia.viatura.tipoCombustivel ? `(${dia.viatura.tipoCombustivel.toUpperCase()})` : ''}
                </div>
                <div className="text-xs font-bold text-slate-600 mt-0.5">
                  Ref.: R$ {formatarNumeroSeguro(dia?.precoLitro ?? dia?.precoCombustivelAtual, 2, '5,85')}/L
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Proteção mecânica & ECU */}
        <section className="dossie-bloco">
          <h2 className={tituloSecao}>Proteção Mecânica &amp; ECU</h2>
          {dia.ecu.disponivel ? (
            <div className="space-y-2">
              {dia.ecu.superaquecimento && (
                <div className="bg-red-600 text-white rounded-lg px-3 py-2 text-[11px] font-black uppercase">
                  ⚠ ALERTA CRÍTICO: Risco de Superaquecimento / Danos ao Motor
                </div>
              )}
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div className={`border rounded-lg p-2 ${dia.ecu.superaquecimento ? 'border-red-500 bg-red-50' : 'border-slate-300'}`}>
                  <div className="text-[9px] uppercase text-slate-500 font-bold">Temp. máxima do motor</div>
                  <div className={`text-base font-black ${dia.ecu.superaquecimento ? 'text-red-600' : ''}`}>{dia.ecu.tempMax !== null ? `${dia.ecu.tempMax} °C` : '—'}</div>
                </div>
                <div className="border border-slate-300 rounded-lg p-2">
                  <div className="text-[9px] uppercase text-slate-500 font-bold">
                    Rotação {dia.ecu.rpmMedio ? `(Média: ${dia.ecu.rpmMedio} RPM)` : 'Máxima'}
                  </div>
                  <div className="text-base font-black">{dia.ecu.rpmMax !== null ? `${dia.ecu.rpmMax} RPM` : '—'}</div>
                </div>
                <div className="border border-slate-300 rounded-lg p-2">
                  <div className="text-[9px] uppercase text-slate-500 font-bold">
                    Tensão Bateria {dia.ecu.tensaoMedia ? `(Média: ${dia.ecu.tensaoMedia} V)` : 'Mínima'}
                  </div>
                  <div className="text-base font-black">
                    {dia.ecu.tensaoMin !== null && dia.ecu.tensaoMin !== undefined ? `${Number(dia.ecu.tensaoMin).toFixed(1)} V` : '—'}
                  </div>
                </div>
              </div>
              {(dia.ecu.nivelCombustivel !== null && dia.ecu.nivelCombustivel !== undefined) ||
              (dia.ecu.mafMedio !== null && dia.ecu.mafMedio !== undefined) ? (
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="border border-slate-300 rounded-lg p-2">
                    <div className="text-[9px] uppercase text-slate-500 font-bold">Nível de Combustível (ECU)</div>
                    <div className="text-sm font-black">
                      {dia.ecu.nivelCombustivel !== null && dia.ecu.nivelCombustivel !== undefined
                        ? `${Math.round(dia.ecu.nivelCombustivel)}%`
                        : '—'}
                    </div>
                  </div>
                  <div className="border border-slate-300 rounded-lg p-2">
                    <div className="text-[9px] uppercase text-slate-500 font-bold">Fluxo de Ar MAF Médio</div>
                    <div className="text-sm font-black">
                      {dia.ecu.mafMedio !== null && dia.ecu.mafMedio !== undefined
                        ? `${Number(dia.ecu.mafMedio).toFixed(1)} g/s`
                        : '—'}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="border border-dashed border-slate-300 rounded-lg px-3 py-2 text-[11px] text-slate-600 italic">
              {dia.ecu.origemCelular
                ? 'Telemetria OBD2 não vinculada para este trajeto'
                : 'Nenhuma leitura de ECU registrada neste trajeto'}
            </div>
          )}
        </section>

        {/* 5. Mapa com traçado */}
        <section className="dossie-bloco">
          <h2 className={tituloSecao}>Traçado do Percurso da Corrida</h2>
          <div ref={mapRef} className="w-full border border-slate-300 rounded-lg overflow-hidden" style={{ height: '280px' }} />
          <div className="flex items-center gap-4 text-[10px] text-slate-600 mt-1">
            <span><b style={{ color: '#059669' }}>Início</b></span>
            <span><b style={{ color: '#ca8a04' }}>Parado 1, 2…</b></span>
            <span><b style={{ color: '#dc2626' }}>Finalizado</b></span>
          </div>
        </section>

        {/* 6. Relatório cronológico das paradas */}
        <section className="dossie-bloco">
          <h2 className={tituloSecao}>
            Relatório Cronológico das Paradas (≥ {dia.tempoMinParadaMin || 3} min em até {dia.raioParadaMetros || 25} m)
          </h2>
          {dia.paradas.length === 0 ? (
            <div className="text-[11px] text-slate-600 italic">
              Nenhuma parada igual ou superior a {dia.tempoMinParadaMin || 3} minutos identificada neste dia.
            </div>
          ) : (
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-100 text-left">
                  <th className="border border-slate-300 px-2 py-1 w-20">Rótulo</th>
                  <th className="border border-slate-300 px-2 py-1 w-24">Início</th>
                  <th className="border border-slate-300 px-2 py-1 w-24">Duração</th>
                  <th className="border border-slate-300 px-2 py-1">Endereço / Via</th>
                </tr>
              </thead>
              <tbody>
                {dia.paradas.map(p => (
                  <tr key={p.id}>
                    <td className="border border-slate-300 px-2 py-1 font-bold">
                      {p.numero !== null ? `Parado ${p.numero}` : (p.tipo === 'partida' ? 'Início' : 'Finalizado')}
                    </td>
                    <td className="border border-slate-300 px-2 py-1 font-mono">{fmtHora(p.inicioMs)}</td>
                    <td className="border border-slate-300 px-2 py-1 font-bold">{fmtDuracao(p.duracaoMin)}</td>
                    <td className="border border-slate-300 px-2 py-1">
                      {p.endereco}
                      {p.tipo !== 'intermediaria' && (
                        <span className="text-slate-500"> ({p.tipo === 'partida' ? 'no início' : 'no encerramento'})</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {/* 7. Total Individual da Corrida (assinaturas e total geral consolidado na última página) */}
        <section className="dossie-bloco bg-slate-100 border border-slate-400 rounded-lg px-3 py-2 mt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <span className="font-black uppercase tracking-wider text-slate-800">
              Total Individual da Corrida #{dia.diaNumero}
            </span>
            <div className="flex flex-wrap items-center gap-3 font-mono font-bold text-slate-900">
              <span>Distância: {formatarDistanciaLegivel(distExibir, 'km')}</span>
              <span>•</span>
              <span>Tempo: {dia.duracaoRealTexto || fmtDuracao((Number(dia.transitoMin) || 0) + (Number(dia.paradoMin) || 0))}</span>
              <span>•</span>
              <span className="text-cyan-900">Combustível: {formatarNumeroSeguro(dia?.litrosFinais ?? dia?.litrosConsumidos, 2, '0,00')} L</span>
              <span>•</span>
              <span className="text-emerald-800">Custo: R$ {formatarNumeroSeguro(dia?.custoTotalCorrida ?? dia?.custoTotalEstimado, 2, '0,00')}</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

const DossieBordo: React.FC<{ dias: DossieDadosDia[]; onFechar: () => void }> = ({ dias, onFechar }) => {
  return createPortal(
    <div
      id="dossie-portal"
      className="fixed inset-0 z-[3000] bg-slate-950/90 overflow-auto p-4 sm:p-8"
    >
      <style>{CSS_IMPRESSAO}</style>

      <div className="no-print max-w-[190mm] mx-auto mb-4 flex items-center justify-between gap-3 bg-slate-900/90 p-3 rounded-2xl border border-slate-800 shadow-xl">
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-200 font-bold">Pré-visualização do Dossiê de Auditoria</span>
          <span className="text-[11px] bg-sky-500/20 text-sky-400 border border-sky-500/30 px-2 py-0.5 rounded-full font-semibold">
            {dias.length} {dias.length === 1 ? 'dia operacional (1 folha A4)' : 'dias operacionais (1 folha por dia)'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer transition-all active:scale-95"
          >
            <Printer className="w-4 h-4" /> Imprimir / Salvar PDF
          </button>
          <button
            type="button"
            onClick={onFechar}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 cursor-pointer transition-all"
          >
            <X className="w-4 h-4" /> Fechar
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-[190mm] space-y-6 print:space-y-0">
        {dias.map(dia => (
          <FolhaDossieDia key={dia.dataYmd} dia={dia} />
        ))}
      </div>
    </div>,
    document.body
  );
};

const HistoricoRotas: React.FC = () => {
  const { veiculos, motoristas, tenantAtual, tenantAtivoId, usuarioAtual } = useStore();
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

  const motoristasDoTenant = (motoristas || []).filter(m => {
    if (!m) return false;
    if (targetTid && m.tenant_id) {
      return String(m.tenant_id) === String(targetTid);
    }
    return true;
  });

  const [veiculoId, setVeiculoId] = useState<string>('');
  const [motoristaFiltroId, setMotoristaFiltroId] = useState<string>('todos');
  const [dataInicio, setDataInicio] = useState<string>(() => {
    return extrairDataSegura(new Date().toISOString());
  });
  const [dataFim, setDataFim] = useState<string>(() => {
    return extrairDataSegura(new Date().toISOString());
  });
  const [filtroRapido, setFiltroRapido] = useState<'hoje' | 'ontem' | '7dias' | 'mes' | 'custom'>('hoje');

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

  // Sessões (corridas) e Dossiê de Bordo
  const [sessoes, setSessoes] = useState<RelatorioSessao[]>([]);
  const [sessaoSelecionadaId, setSessaoSelecionadaId] = useState<string>('todas');
  const [historicoSessaoId, setHistoricoSessaoId] = useState<string>('');
  const [enderecos, setEnderecos] = useState<Record<string, string>>({});
  const [dossieAberto, setDossieAberto] = useState<boolean>(false);
  const [preparandoDossie, setPreparandoDossie] = useState<boolean>(false);
  const [dossieDias, setDossieDias] = useState<DossieDadosDia[]>([]);
  const [modoOperacaoSistema, setModoOperacaoSistema] = useState<string>('modo_b');

  // Consulta parametrizacao_sistema usando o tenant_id da sessão ativa (ou fallback para tenant-pmcv)
  useEffect(() => {
    let cancelado = false;
    async function carregarModoOperacao() {
      if (!isSupabaseConfigured || !supabase) return;
      try {
        const tid = String(targetTid || 'tenant-pmcv');
        let { data, error } = await supabase
          .from('parametrizacao_sistema')
          .select('modo_operacao, modo_encerramento_viagem')
          .eq('tenant_id', tid)
          .limit(1)
          .single();

        if ((error || !data) && tid !== 'tenant-pmcv') {
          const fb = await supabase.from('parametrizacao_sistema').select('modo_operacao, modo_encerramento_viagem').limit(1).single();
          if (fb.data) {
            data = fb.data;
          }
        }

        if (data && !cancelado) {
          const modo = (data.modo_operacao === 'modo_b' || data.modo_encerramento_viagem === 'MODO_B_IMEDIATO')
            ? 'modo_b'
            : (data.modo_operacao || 'modo_b');
          setModoOperacaoSistema(modo);
        }
      } catch (err) {
        console.warn('[HistoricoRotas] Erro ao carregar modo_operacao do tenant:', err);
      }
    }
    carregarModoOperacao();
    return () => { cancelado = true; };
  }, [targetTid]);

  // Referências para o mapa Leaflet
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const activeMarkerRef = useRef<L.Marker | null>(null);
  const paradasLayerRef = useRef<L.LayerGroup | null>(null);

  // Utilitários de manipulação de data local YYYY-MM-DD
  const formatYmd = (d: Date) => {
    try {
      const ano = d.getFullYear();
      const mes = String(d.getMonth() + 1).padStart(2, '0');
      const dia = String(d.getDate()).padStart(2, '0');
      return `${ano}-${mes}-${dia}`;
    } catch (e) {
      return extrairDataSegura(new Date().toISOString());
    }
  };

  const aplicarFiltroRapido = (tipo: 'hoje' | 'ontem' | '7dias' | 'mes') => {
    setFiltroRapido(tipo);
    setSessaoSelecionadaId('todas');
    const agora = new Date();
    if (tipo === 'hoje') {
      const hoje = formatYmd(agora);
      setDataInicio(hoje);
      setDataFim(hoje);
    } else if (tipo === 'ontem') {
      const ontem = new Date(agora);
      ontem.setDate(agora.getDate() - 1);
      const str = formatYmd(ontem);
      setDataInicio(str);
      setDataFim(str);
    } else if (tipo === '7dias') {
      const d7 = new Date(agora);
      d7.setDate(agora.getDate() - 6);
      setDataInicio(formatYmd(d7));
      setDataFim(formatYmd(agora));
    } else if (tipo === 'mes') {
      const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1);
      setDataInicio(formatYmd(inicioMes));
      setDataFim(formatYmd(agora));
    }
  };

  // Sincroniza veiculoId com o primeiro veículo disponível da entidade ativa
  useEffect(() => {
    if (veiculosDoTenant.length > 0 && (!veiculoId || !veiculosDoTenant.some(v => String(v.id) === String(veiculoId)))) {
      setVeiculoId(String(veiculosDoTenant[0].id));
    } else if (veiculosDoTenant.length === 0) {
      setVeiculoId('');
      setHistorico([]);
      setSessoes([]);
      setSessaoSelecionadaId('todas');
      setPontoIdx(0);
      setReproduzindo(false);
    }
  }, [veiculosDoTenant, veiculoId]);

  // Reset defensivo ao alternar de Tenant / Organização
  useEffect(() => {
    setHistorico([]);
    setSessoes([]);
    setSessaoSelecionadaId('todas');
    setPontoIdx(0);
    setReproduzindo(false);
  }, [tenantAtual?.id, tenantAtivoId]);

  // Normaliza intervalo de datas [inicio, fim] garantindo coerência mesmo se invertido
  const obterIntervaloDatas = () => {
    const dIni = dataInicio && dataFim && dataInicio > dataFim ? dataFim : dataInicio;
    const dFim = dataInicio && dataFim && dataInicio > dataFim ? dataInicio : dataFim;
    const fmtBr = (ymd: string) => {
      const p = safeSplitLocal(ymd, '-');
      return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : ymd;
    };
    return {
      inicio: dIni,
      fim: dFim,
      isoInicio: `${dIni}T00:00:00.000-04:00`,
      isoFim: `${dFim}T23:59:59.999-04:00`,
      periodoLabel: dIni === dFim ? fmtBr(dIni) : `${fmtBr(dIni)} a ${fmtBr(dFim)}`
    };
  };

  // Deriva corridas a partir de pontos de telemetria quando sessoes_viatura não tiver registros
  // ou houver pontos órfãos (sessao_id nulo) no período selecionado
  const derivarCorridasDePontos = (pontosValidos: HistoricoPosicao[], vidRef?: string): RelatorioSessao[] => {
    if (!pontosValidos || pontosValidos.length === 0) return [];

    const vidUsado = vidRef || veiculoId;
    const veicRef = veiculosDoTenant.find(v => String(v.id) === String(vidUsado));
    const motoristaFiltrado = motoristaFiltroId && motoristaFiltroId !== 'todos'
      ? motoristasDoTenant.find(m => String(m.id) === String(motoristaFiltroId))
      : null;

    // Agrupa por sessao_id se existir
    const mapaSessoesId = new Map<string, HistoricoPosicao[]>();
    const pontosSemSessao: HistoricoPosicao[] = [];

    pontosValidos.forEach(p => {
      if (p.sessao_id && String(p.sessao_id).trim() && String(p.sessao_id) !== 'sem_sessao') {
        const sid = String(p.sessao_id).trim();
        if (!mapaSessoesId.has(sid)) mapaSessoesId.set(sid, []);
        mapaSessoesId.get(sid)!.push(p);
      } else {
        pontosSemSessao.push(p);
      }
    });

    const corridasDerivadas: RelatorioSessao[] = [];

    // 1. Pontos com sessao_id gravado que não estavam na listagem de sessoes_viatura
    if (mapaSessoesId.size > 0) {
      mapaSessoesId.forEach((pts, sid) => {
        if (pts.length === 0) return;
        pts.sort((a, b) => parseTs(a.capturado_em || a.data_hora_gps || a.data_hora) - parseTs(b.capturado_em || b.data_hora_gps || b.data_hora));
        const pIni = pts[0];
        const pFim = pts[pts.length - 1];
        const { distanciaKm: distKm } = calcularDistanciaCanonicaKm(pts);

        const motoristaNome = motoristaFiltrado?.nome
          || (pts.find(p => (p as any).motorista_nome) as any)?.motorista_nome
          || veicRef?.motorista_ativo_nome
          || veicRef?.motorista?.nome
          || 'Condutor Operacional';
        const motoristaId = motoristaFiltrado?.id
          || pts.find(p => p.motorista_id)?.motorista_id
          || veicRef?.motorista_ativo_id
          || veicRef?.motorista_id
          || '';

        const dataIniStr = String(pIni?.capturado_em || pIni?.data_hora_gps || pIni?.data_hora || (pIni as any)?.data_hora_servidor || '');
        const dataFimStr = String(pFim?.capturado_em || pFim?.data_hora_gps || pFim?.data_hora || (pFim as any)?.data_hora_servidor || '');

        corridasDerivadas.push({
          id: sid,
          tenant_id: veicRef?.tenant_id || String(targetTid || ''),
          veiculo_id: vidUsado,
          motorista_id: motoristaId as any,
          motorista_nome: motoristaNome,
          iniciado_em: dataIniStr,
          finalizado_em: dataFimStr || null,
          status: 'finalizado',
          distancia_km: Number(distKm.toFixed(2)),
          distancia_total_km: Number(distKm.toFixed(2)),
          origem_nome: `Ponto Inicial (${Number(pIni.latitude).toFixed(4)}, ${Number(pIni.longitude).toFixed(4)})`,
          destino_nome: `Ponto Final (${Number(pFim.latitude).toFixed(4)}, ${Number(pFim.longitude).toFixed(4)})`
        });
      });
    }

    // 2. Pontos sem sessao_id: agrupa por interrupção > 5 minutos ou troca de dia civil
    if (pontosSemSessao.length > 0) {
      pontosSemSessao.sort((a, b) => parseTs(a.capturado_em || a.data_hora_gps || a.data_hora) - parseTs(b.capturado_em || b.data_hora_gps || b.data_hora));
      const gruposGap: HistoricoPosicao[][] = [];
      let grupoAtual: HistoricoPosicao[] = [pontosSemSessao[0]];

      for (let i = 1; i < pontosSemSessao.length; i++) {
        const strAnt = String(pontosSemSessao[i - 1].capturado_em || pontosSemSessao[i - 1].data_hora_gps || pontosSemSessao[i - 1].data_hora || '');
        const strAtual = String(pontosSemSessao[i].capturado_em || pontosSemSessao[i].data_hora_gps || pontosSemSessao[i].data_hora || '');
        const tAnt = parseTs(strAnt);
        const tAtual = parseTs(strAtual);
        const gapMs = tAtual - tAnt;
        const diaAnt = formatarDataHoraLocal(strAnt).dataIsoLocal || extrairDataSegura(strAnt);
        const diaAtual = formatarDataHoraLocal(strAtual).dataIsoLocal || extrairDataSegura(strAtual);

        if ((!isNaN(gapMs) && gapMs > 5 * 60000) || (diaAnt && diaAtual && diaAnt !== diaAtual)) {
          gruposGap.push(grupoAtual);
          grupoAtual = [pontosSemSessao[i]];
        } else {
          grupoAtual.push(pontosSemSessao[i]);
        }
      }
      if (grupoAtual.length > 0) {
        gruposGap.push(grupoAtual);
      }

      const temGrupoMultiPonto = gruposGap.some(g => g.length >= 2);
      const gruposFiltrados = temGrupoMultiPonto ? gruposGap.filter(g => g.length >= 2) : gruposGap;

      gruposFiltrados.forEach((pts, gIdx) => {
        if (pts.length === 0) return;
        const pIni = pts[0];
        const pFim = pts[pts.length - 1];
        const { distanciaKm: distKm } = calcularDistanciaCanonicaKm(pts);

        const dataIniStr = String(pIni?.capturado_em || pIni?.data_hora_gps || pIni?.data_hora || (pIni as any)?.data_hora_servidor || '');
        const dataFimStr = String(pFim?.capturado_em || pFim?.data_hora_gps || pFim?.data_hora || (pFim as any)?.data_hora_servidor || '');
        const pseudoId = `trecho_${gIdx + 1}_${pIni.id || iDateHash(dataIniStr)}`;
        const motoristaNome = motoristaFiltrado?.nome
          || (pts.find(p => (p as any).motorista_nome) as any)?.motorista_nome
          || veicRef?.motorista_ativo_nome
          || veicRef?.motorista?.nome
          || 'Condutor Operacional';
        const motoristaId = motoristaFiltrado?.id
          || pts.find(p => p.motorista_id)?.motorista_id
          || veicRef?.motorista_ativo_id
          || veicRef?.motorista_id
          || '';

        corridasDerivadas.push({
          id: pseudoId,
          tenant_id: veicRef?.tenant_id || String(targetTid || ''),
          veiculo_id: vidUsado,
          motorista_id: motoristaId as any,
          motorista_nome: motoristaNome,
          iniciado_em: dataIniStr,
          finalizado_em: dataFimStr,
          status: 'finalizado',
          distancia_km: Number(distKm.toFixed(2)),
          distancia_total_km: Number(distKm.toFixed(2)),
          origem_nome: `Partida (${Number(pIni.latitude).toFixed(4)}, ${Number(pIni.longitude).toFixed(4)})`,
          destino_nome: `Chegada (${Number(pFim.latitude).toFixed(4)}, ${Number(pFim.longitude).toFixed(4)})`
        });
      });
    }

    // Ordena as corridas pela data/hora mais recente para o seletor
    return corridasDerivadas.sort((a, b) => {
      const tA = parseTs(a.iniciado_em);
      const tB = parseTs(b.iniciado_em);
      return tB - tA;
    });
  };

  const iDateHash = (d?: string) => (d ? d.replace(/[-:T Z.]/g, '').slice(-8) : String(Date.now()));

  // Função para carregar pontos de telemetria 100% nativa do Supabase com filtro de data, motorista e sessão
  const carregarHistorico = async (idParaCarregar?: string, sessId?: string, sessoesBase?: RelatorioSessao[]) => {
    const vid = idParaCarregar || veiculoId;
    if (!vid) {
      setHistorico([]);
      return;
    }

    setCarregando(true);
    setReproduzindo(false);

    const sFiltroId = sessId !== undefined ? sessId : sessaoSelecionadaId;
    const listaSessoesAtual = sessoesBase || sessoes;
    const veicRef = veiculosDoTenant.find(v => String(v.id) === String(vid));
    const { inicio: dIni, fim: dFim, isoInicio, isoFim } = obterIntervaloDatas();

    try {
      const sess = (sFiltroId && sFiltroId !== 'todas') ? listaSessoesAtual.find(s => String(s.id) === String(sFiltroId)) : null;

      // Precisão do filtro de motorista quando não há sessoes_viatura para aquele condutor no período:
      // Só permite consultar pontos órfãos (sessao_id nulo) se o motorista filtrado for o condutor vinculado à viatura.
      const filtroMotoristaAtivo = Boolean(motoristaFiltroId && motoristaFiltroId !== 'todos');
      const idsSessoesReaisMotorista = listaSessoesAtual
        .map(s => String(s.id))
        .filter(id => id && !id.startsWith('trecho_'));
      const motoristaCombinaComViatura = Boolean(
        veicRef && (
          String(veicRef.motorista_ativo_id || '') === String(motoristaFiltroId) ||
          String(veicRef.motorista_id || '') === String(motoristaFiltroId)
        )
      );

      if (filtroMotoristaAtivo && sFiltroId === 'todas' && idsSessoesReaisMotorista.length === 0 && !motoristaCombinaComViatura) {
        setHistorico([]);
        setSessoes([]);
        setPontoIdx(0);
        setHistoricoSessaoId('');
        return;
      }

      let pontosValidos: HistoricoPosicao[] = [];

      if (isSupabaseConfigured && supabase) {
        // Paginação automática sem limite de 1000 pontos para viagens longas (100% dos pontos)
        const posicoes = await buscarTodosPontosPaginadosSupabase(client => {
          let q = client
            .from('historico_posicoes')
            .select('*')
            .order('capturado_em', { ascending: true })
            .order('criado_em', { ascending: true });

          if (targetTid) {
            q = q.eq('tenant_id', String(targetTid));
          }

          // Quando uma corrida/sessão real específica é selecionada, consulta estritamente por sessao_id
          // sem recortar por meia-noite e sem misturar pontos de outras corridas.
          // Nota: public.historico_posicoes não possui coluna motorista_id; o filtro por motorista atua via sessoes_viatura.
          if (sFiltroId && sFiltroId !== 'todas' && !String(sFiltroId).startsWith('trecho_')) {
            q = q.eq('sessao_id', String(sFiltroId));
          } else {
            q = q.gte('capturado_em', isoInicio).lte('capturado_em', isoFim);
            if (vid && vid !== 'todos') {
              q = q.eq('veiculo_id', vid);
            }
            if (filtroMotoristaAtivo) {
              if (idsSessoesReaisMotorista.length > 0) {
                q = q.in('sessao_id', idsSessoesReaisMotorista);
              } else {
                // Apenas pontos órfãos legados (sem sessao_id de outro condutor)
                q = q.is('sessao_id', null);
              }
            }
          }

          return q;
        }, 1000);

        if (posicoes && posicoes.length > 0) {
          pontosValidos = posicoes
            .map((p: any): HistoricoPosicao => ({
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
              temperatura_motor: p.temperatura_motor !== null && p.temperatura_motor !== undefined ? Number(p.temperatura_motor) : undefined,
              rpm: p.rpm !== null && p.rpm !== undefined ? Number(p.rpm) : undefined,
              tensao_bateria: p.tensao_bateria !== null && p.tensao_bateria !== undefined ? Number(p.tensao_bateria) : undefined,
              odometro: Number(p.odometro_km || p.odometro || 0),
              distancia_percorrida_m: p.distancia_percorrida_m !== null && p.distancia_percorrida_m !== undefined ? Number(p.distancia_percorrida_m) : undefined,
              fonte_dado: p.evento_tipo === 'TRACKING' ? 'obd_bluetooth' : (p.fonte_dado || 'celular'),
              precisao_gps: p.precisao_gps ? Number(p.precisao_gps) : undefined,
              capturado_em: p.capturado_em || p.criado_em,
              data_hora: p.capturado_em || p.criado_em || new Date().toISOString(),
              data_hora_gps: p.capturado_em || p.criado_em,
              data_hora_servidor: p.criado_em,
              dados_extras_json: p.dados_extras_json || {}
            }))
            .filter(p => {
              const lat = Number(p.latitude);
              const lng = Number(p.longitude);
              return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
            });
        }
      }

      // Fallback para cache local caso Supabase não retorne posições
      if (pontosValidos.length === 0) {
        let pontos: HistoricoPosicao[] = [];
        if (sess && !String(sess.id).startsWith('trecho_')) {
          pontos = await supabaseApi.getHistoricoPeriodo(
            vid,
            sess.iniciado_em,
            sess.finalizado_em || null,
            filtroMotoristaAtivo ? motoristaFiltroId : undefined,
            sess.id
          );
        } else if (!filtroMotoristaAtivo || idsSessoesReaisMotorista.length > 0 || motoristaCombinaComViatura) {
          pontos = await supabaseApi.getHistorico(
            vid,
            targetTid,
            dIni,
            dFim,
            filtroMotoristaAtivo ? motoristaFiltroId : undefined
          );
        }
        pontosValidos = (pontos || []).filter(p => {
          const lat = Number(p.latitude);
          const lng = Number(p.longitude);
          return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
        });
      }

      // Isolamento estrito de 1 corrida quando uma corrida específica estiver selecionada
      if (sFiltroId && sFiltroId !== 'todas') {
        pontosValidos = filtrarPontosDaCorrida(pontosValidos, sess, sFiltroId);
      }

      // Aplica deduplicação estrita de pontos duplicados (mesmo segundo e coordenada)
      const pontosDeduplicados = deduplicarPontosHistorico(pontosValidos);

      setHistorico(pontosDeduplicados);
      setPontoIdx(0);
      setHistoricoSessaoId(sess ? String(sess.id) : (sFiltroId && sFiltroId !== 'todas' ? String(sFiltroId) : ''));

      // RECONSTRUÇÃO HÍBRIDA DE CORRIDAS DO PERÍODO:
      // Garante que nunca exiba lista vazia quando há pontos/trajeto no mapa — tanto quando
      // sessoes_viatura está vazia quanto quando há pontos órfãos (sessao_id = null) misturados.
      if (sFiltroId === 'todas' && pontosDeduplicados.length > 0) {
        const idsExistentes = new Set(listaSessoesAtual.map(s => String(s.id)));
        const pontosNaoCatalogados = listaSessoesAtual.length === 0
          ? pontosDeduplicados
          : pontosDeduplicados.filter(p => {
              const sid = p.sessao_id !== null && p.sessao_id !== undefined ? String(p.sessao_id).trim() : '';
              return !sid || sid === 'sem_sessao' || !idsExistentes.has(sid);
            });

        if (pontosNaoCatalogados.length > 0) {
          const derivadas = derivarCorridasDePontos(pontosNaoCatalogados, vid);
          if (derivadas.length > 0) {
            const mapaMesclado = new Map<string, RelatorioSessao>();
            listaSessoesAtual.forEach(s => mapaMesclado.set(String(s.id), s));
            derivadas.forEach(d => {
              if (!mapaMesclado.has(String(d.id))) {
                mapaMesclado.set(String(d.id), d);
              }
            });
            const sessoesConsolidadas = Array.from(mapaMesclado.values()).sort(
              (a, b) => parseTs(b.iniciado_em) - parseTs(a.iniciado_em)
            );
            setSessoes(sessoesConsolidadas);
          }
        }
      }
    } catch (err) {
      console.error('[HistoricoRotas] Erro ao buscar pontos de telemetria no Supabase:', err);
      setHistorico([]);
      setHistoricoSessaoId(sFiltroId && sFiltroId !== 'todas' ? sFiltroId : '');
    } finally {
      setCarregando(false);
    }
  };

  // Carrega as sessões (corridas) da viatura 100% nativa do Supabase
  const carregarSessoes = async (vid: string): Promise<RelatorioSessao[]> => {
    const { inicio: dIni, fim: dFim, isoInicio, isoFim } = obterIntervaloDatas();
    try {
      if (isSupabaseConfigured && supabase) {
        let querySessoes = supabase
          .from('sessoes_viatura')
          .select('*, veiculos(placa, marca, modelo, ano, chassi, foto_url), motoristas(nome, cpf, foto_url)')
          .gte('iniciado_em', isoInicio)
          .lte('iniciado_em', isoFim)
          .order('iniciado_em', { ascending: false });

        if (targetTid) {
          querySessoes = querySessoes.eq('tenant_id', String(targetTid));
        }

        if (vid && vid !== 'todos') {
          querySessoes = querySessoes.eq('veiculo_id', vid);
        }

        // Se motorista selecionado for diferente de "todos", filtrar estritamente
        if (motoristaFiltroId && motoristaFiltroId !== 'todos') {
          querySessoes = querySessoes.eq('motorista_id', motoristaFiltroId);
        }

        const { data: sessoesData, error: errSessoes } = await querySessoes;

        if (!errSessoes && sessoesData && sessoesData.length > 0) {
          const resultado: RelatorioSessao[] = sessoesData.map((s: any) => {
            const veic = s.veiculos || {};
            const mot = s.motoristas || {};
            const df = (s.dados_fechamento && typeof s.dados_fechamento === 'object') ? s.dados_fechamento : {};
            const distKm = s.distancia_total_km ?? s.distancia_km ?? (s.distancia_final_m ? Number((s.distancia_final_m / 1000).toFixed(2)) : 0);
            const stSess = String(s.status_sessao || s.status || '').toUpperCase();
            const isAtiva = stSess === 'ATIVA' || stSess === 'EM_ANDAMENTO' || stSess === 'ATIVO' || stSess === 'ABERTA';
            const duracaoSeg = Number(s.tempo_movimento_segundos || 0) + Number(s.tempo_parado_segundos || 0);

            return {
              ...s,
              status: isAtiva ? 'ativo' : 'finalizado',
              veiculo_placa: veic.placa || s.veiculo_placa || null,
              veiculo_marca: veic.marca || s.veiculo_marca || null,
              veiculo_modelo: veic.modelo || s.veiculo_modelo || null,
              veiculo_ano: veic.ano || s.veiculo_ano || null,
              veiculo_chassi: veic.chassi || s.veiculo_chassi || null,
              veiculo_foto_url: veic.foto_url || s.veiculo_foto_url || null,
              motorista_nome: mot.nome || df.motorista_nome || s.motorista_nome || null,
              motorista_cpf: mot.cpf || s.motorista_cpf || null,
              motorista_foto_url: mot.foto_url || s.motorista_foto_url || null,
              km_inicial: s.hodometro_inicial ?? s.km_inicial ?? 0,
              km_final: s.hodometro_final ?? s.km_final ?? null,
              distancia_km: Number(distKm),
              distancia_total_km: Number(distKm),
              finalizado_em: s.finalizado_em || s.encerrado_em || null,
              origem_nome: s.origem_nome || df.origem_nome || null,
              destino_nome: s.destino_nome || df.destino_nome || null,
              duracao_minutos: s.duracao_minutos ?? df.duracao_minutos ?? (duracaoSeg > 0 ? Math.max(1, Math.round(duracaoSeg / 60)) : null),
              tempo_parado_minutos: s.tempo_parado_minutos ?? df.tempo_parado_minutos ?? (s.tempo_parado_segundos ? Math.round(Number(s.tempo_parado_segundos) / 60) : 0),
              velocidade_maxima: s.velocidade_maxima ?? df.velocidade_maxima ?? null,
              consumo_medio_kml: s.consumo_medio_kml ?? df.consumo_medio_kml ?? null,
              combustivel_estimado_l: s.consumo_combustivel_estimado ?? df.consumo_combustivel_estimado ?? null,
              temp_motor_max: s.temp_motor_max ?? df.temp_motor_max ?? null,
              rpm_maximo: s.rpm_maximo ?? df.rpm_maximo ?? null,
              tensao_bateria_min: s.tensao_bateria_min ?? df.tensao_bateria_min ?? null,
              alerta_superaquecimento: s.alerta_superaquecimento ?? df.alerta_superaquecimento ?? 0,
              trajeto_polilinha: s.trajeto_polilinha ?? df.trajeto_polilinha ?? null
            };
          });

          setSessoes(resultado);
          return resultado;
        }
      }

      // Fallback para getRelatorioSessoes local
      const lista = await supabaseApi.getRelatorioSessoes(
        vid,
        targetTid || undefined,
        50,
        motoristaFiltroId && motoristaFiltroId !== 'todos' ? motoristaFiltroId : undefined,
        dIni,
        dFim
      );
      const resultado = lista || [];
      setSessoes(resultado);
      return resultado;
    } catch (err) {
      console.warn('[HistoricoRotas] Erro ao buscar sessões:', err);
      setSessoes([]);
      return [];
    }
  };

  // Evita double-fetch quando o filtro de contexto redefine sessaoSelecionadaId para 'todas'
  const pularProximoFetchSessaoRef = useRef<string | null>(null);

  // Sempre que os filtros de contexto mudarem (datas, veículo, motorista ou tenant),
  // recarrega as sessões e todos os pontos do período selecionado mantendo 'todas' ativo por padrão
  useEffect(() => {
    let ativo = true;
    pularProximoFetchSessaoRef.current = 'todas';
    setSessaoSelecionadaId('todas');
    setHistoricoSessaoId('');
    setHistorico([]);
    setSessoes([]);
    setPontoIdx(0);
    setReproduzindo(false);

    if (veiculoId) {
      carregarSessoes(veiculoId).then(sessoesCarregadas => {
        if (!ativo) return;
        carregarHistorico(veiculoId, 'todas', sessoesCarregadas);
      });
    } else {
      setCarregando(false);
    }

    return () => {
      ativo = false;
    };
  }, [veiculoId, targetTid, dataInicio, dataFim, motoristaFiltroId]);

  // Recarrega histórico quando a sessão selecionada muda manualmente
  useEffect(() => {
    if (!veiculoId) return;
    if (pularProximoFetchSessaoRef.current === sessaoSelecionadaId) {
      pularProximoFetchSessaoRef.current = null;
      return;
    }
    carregarHistorico(veiculoId, sessaoSelecionadaId);
  }, [sessaoSelecionadaId]);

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
    paradasLayerRef.current = L.layerGroup().addTo(map);

    let montado = true;
    const t = setTimeout(() => {
      if (montado && mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize();
      }
    }, 250);

    return () => {
      montado = false;
      clearTimeout(t);
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Renderiza a rota e os marcadores de Início e Fim sempre que o histórico for atualizado
  useEffect(() => {
    let cancelado = false;
    const map = mapInstanceRef.current;
    const routeLayerGroup = routeLayerGroupRef.current;
    if (!map || !routeLayerGroup || typeof window === 'undefined' || !L) return;

    // Limpa desenhos e marcadores anteriores
    routeLayerGroup.clearLayers();
    activeMarkerRef.current = null;

    if (!historico || historico.length === 0) return;

    const renderizarRotaComOSRM = async () => {
      try {
        // 1. Processamento completo com Map Matching OSRM, filtro cinemático e corte de lacunas
        const segmentosProcessados = await RouteMatchingService.processarTrajetoCompleto(historico);
        if (cancelado) return;

        if (!Array.isArray(segmentosProcessados) || segmentosProcessados.length === 0) {
          throw new Error('Segmentos vazios retornados pelo matching');
        }

        routeLayerGroup.clearLayers();

        let totalPontosValidos = 0;
        let primeiroPonto: [number, number] | null = null;
        let ultimoPonto: [number, number] | null = null;
        const todasCoordenadas: [number, number][] = [];

        // Paleta de cores para isolar visualmente múltiplas corridas (Trajeto 01, Trajeto 02, etc.)
        const CORES_CORRIDAS = [
          { principal: '#0284c7', glow: '#38bdf8' }, // Azul CCO
          { principal: '#10b981', glow: '#6ee7b7' }, // Esmeralda
          { principal: '#8b5cf6', glow: '#c4b5fd' }, // Violeta
          { principal: '#f59e0b', glow: '#fcd34d' }, // Âmbar
          { principal: '#ec4899', glow: '#f472b6' }, // Rosa
          { principal: '#06b6d4', glow: '#67e8f9' }, // Ciano
        ];

        // Mapeia sessao_id para índice de cor
        const sessaoIndexMap = new Map<string, number>();
        let proximoSessaoIdx = 0;

        for (const seg of segmentosProcessados) {
          let coordsSeg = (seg?.coordenadas || []).filter((c: any) => Array.isArray(c) && c.length >= 2 && !isNaN(Number(c[0])) && !isNaN(Number(c[1])) && (Number(c[0]) !== 0 || Number(c[1]) !== 0));
          if (coordsSeg.length < 2) continue;

          // Para qualquer trecho sem match viário direto (incluindo trechos curtos com 2 pontos ou fallback),
          // aplica densificação e suavização Catmull-Rom antes de criar L.polyline sem perder pontos válidos.
          if (seg.tipo !== 'rua') {
            try {
              const coordsFormatadas = coordsSeg.map(c => ({ lat: c[0], lng: c[1] }));
              const suavizados = SnapToRoadService.densificarESuavizar(coordsFormatadas, 16, 5);
              if (suavizados && suavizados.length >= 2) {
                coordsSeg = suavizados.map(p => [p.lat, p.lng] as [number, number]);
              }
            } catch (e) {
              console.warn('[HistoricoRotas] Falha ao suavizar segmento:', e);
            }
          }

          totalPontosValidos += coordsSeg.length;
          if (!primeiroPonto) primeiroPonto = coordsSeg[0];
          ultimoPonto = coordsSeg[coordsSeg.length - 1];
          coordsSeg.forEach(c => todasCoordenadas.push(c));

          const sKey = seg.sessaoId ? String(seg.sessaoId) : 'padrao';
          if (!sessaoIndexMap.has(sKey)) {
            sessaoIndexMap.set(sKey, proximoSessaoIdx++);
          }
          const corPar = CORES_CORRIDAS[sessaoIndexMap.get(sKey)! % CORES_CORRIDAS.length];

          if (seg.tipo === 'rua') {
            // Trecho ajustado à rua: polilinha estilizada com brilho e cor específica da sessão
            L.polyline(coordsSeg, {
              color: corPar.glow,
              weight: 8,
              opacity: 0.35,
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(routeLayerGroup);

            L.polyline(coordsSeg, {
              color: corPar.principal,
              weight: 5,
              opacity: 0.95,
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(routeLayerGroup);
          } else {
            // Trecho de trilha suavizada/rural ou sinal fraco: linha tracejada amarela (#f59e0b, dashArray: '6, 8')
            L.polyline(coordsSeg, {
              color: '#f59e0b',
              weight: 4,
              opacity: 0.9,
              dashArray: '6, 8',
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(routeLayerGroup);
          }
        }

        // Garantia de renderização da polilinha (BUILD-303):
        // Se segmentosProcessados descartou trechos curtos ou pontos sem sessao_id, desenha L.polyline diretamente
        // sempre que existirem >= 2 pontos com coordenadas válidas no recorte exibido.
        if (todasCoordenadas.length < 2 && historico.length >= 2) {
          const pontosValidosMapa = historico.filter(
            p => p && !isNaN(Number(p.latitude)) && !isNaN(Number(p.longitude)) && (Number(p.latitude) !== 0 || Number(p.longitude) !== 0)
          );

          if (pontosValidosMapa.length >= 2) {
            const gruposFallback = new Map<string, [number, number][]>();
            pontosValidosMapa.forEach(p => {
              const sKey = p.sessao_id && String(p.sessao_id).trim() && String(p.sessao_id) !== 'sem_sessao'
                ? String(p.sessao_id).trim()
                : 'sem_sessao';
              if (!gruposFallback.has(sKey)) gruposFallback.set(sKey, []);
              gruposFallback.get(sKey)!.push([Number(p.latitude), Number(p.longitude)]);
            });

            for (const [sKey, coordsGrupo] of gruposFallback.entries()) {
              if (coordsGrupo.length < 2) continue;
              let coordsDesenho = coordsGrupo;
              try {
                const ajustadosFallback = await SnapToRoadService.ajustarNaMalhaViaria(
                  coordsGrupo.map(c => ({ lat: c[0], lng: c[1] }))
                );
                if (cancelado) return;
                if (ajustadosFallback && ajustadosFallback.length >= 2) {
                  coordsDesenho = ajustadosFallback.map(p => [p.lat, p.lng] as [number, number]);
                } else {
                  const suav = SnapToRoadService.densificarESuavizar(coordsGrupo.map(c => ({ lat: c[0], lng: c[1] })), 16, 5);
                  if (suav && suav.length >= 2) {
                    coordsDesenho = suav.map(p => [p.lat, p.lng] as [number, number]);
                  }
                }
              } catch {
                try {
                  const suav = SnapToRoadService.densificarESuavizar(coordsGrupo.map(c => ({ lat: c[0], lng: c[1] })), 16, 5);
                  if (suav && suav.length >= 2) {
                    coordsDesenho = suav.map(p => [p.lat, p.lng] as [number, number]);
                  }
                } catch {}
              }

              if (!sessaoIndexMap.has(sKey)) {
                sessaoIndexMap.set(sKey, proximoSessaoIdx++);
              }
              const corPar = CORES_CORRIDAS[sessaoIndexMap.get(sKey)! % CORES_CORRIDAS.length];

              L.polyline(coordsDesenho, {
                color: corPar.glow,
                weight: 7,
                opacity: 0.3,
                lineCap: 'round',
                lineJoin: 'round'
              }).addTo(routeLayerGroup);

              L.polyline(coordsDesenho, {
                color: corPar.principal,
                weight: 4.5,
                opacity: 0.95,
                lineCap: 'round',
                lineJoin: 'round'
              }).addTo(routeLayerGroup);

              totalPontosValidos += coordsDesenho.length;
              if (!primeiroPonto) primeiroPonto = coordsDesenho[0];
              ultimoPonto = coordsDesenho[coordsDesenho.length - 1];
              coordsDesenho.forEach(c => todasCoordenadas.push(c));
            }

            // Fallback unificado caso pontos válidos do mesmo recorte tenham sessao_id misto/nulo com 1 ponto por grupo
            if (todasCoordenadas.length < 2) {
              const coordsUnificadasBrutas: [number, number][] = pontosValidosMapa.map(p => [Number(p.latitude), Number(p.longitude)]);
              let coordsUnificadas = coordsUnificadasBrutas;
              try {
                const ajustadasUnif = await SnapToRoadService.ajustarNaMalhaViaria(
                  coordsUnificadasBrutas.map(c => ({ lat: c[0], lng: c[1] }))
                );
                if (cancelado) return;
                if (ajustadasUnif && ajustadasUnif.length >= 2) {
                  coordsUnificadas = ajustadasUnif.map(p => [p.lat, p.lng] as [number, number]);
                } else {
                  const suavUnif = SnapToRoadService.densificarESuavizar(
                    coordsUnificadasBrutas.map(c => ({ lat: c[0], lng: c[1] })),
                    16,
                    5
                  );
                  if (suavUnif && suavUnif.length >= 2) {
                    coordsUnificadas = suavUnif.map(p => [p.lat, p.lng] as [number, number]);
                  }
                }
              } catch {
                try {
                  const suavUnif = SnapToRoadService.densificarESuavizar(
                    coordsUnificadasBrutas.map(c => ({ lat: c[0], lng: c[1] })),
                    16,
                    5
                  );
                  if (suavUnif && suavUnif.length >= 2) {
                    coordsUnificadas = suavUnif.map(p => [p.lat, p.lng] as [number, number]);
                  }
                } catch {}
              }

              L.polyline(coordsUnificadas, {
                color: '#0284c7',
                weight: 4.5,
                opacity: 0.95,
                lineCap: 'round',
                lineJoin: 'round'
              }).addTo(routeLayerGroup);

              totalPontosValidos += coordsUnificadas.length;
              if (!primeiroPonto) primeiroPonto = coordsUnificadas[0];
              ultimoPonto = coordsUnificadas[coordsUnificadas.length - 1];
              coordsUnificadas.forEach(c => todasCoordenadas.push(c));
            }
          }
        }

        const getIconeStatus = (texto: string, cor: string) => L.divIcon({
          className: 'marker-badge-trajeto',
          html: `<div style="background:${cor};color:#fff;padding:4px 10px;border-radius:9999px;border:2px solid #fff;font-weight:800;font-size:11px;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.45);text-transform:uppercase;">${texto}</div>`,
          iconSize: [80, 26],
          iconAnchor: [40, 13]
        });

        // 2. Agrupamento estrito por sessao_id e renderização de Marcadores de Início e Finalizado
        const sessoesMap = new Map<string, HistoricoPosicao[]>();
        historico.forEach(p => {
          const sId = p.sessao_id ? String(p.sessao_id).trim() : 'sem_sessao';
          if (!sessoesMap.has(sId)) {
            sessoesMap.set(sId, []);
          }
          sessoesMap.get(sId)!.push(p);
        });

        const chavesSessoes = Array.from(sessoesMap.keys());
        const temMultiplasSessoes = chavesSessoes.length > 1;
        let primeiroPontoValidoGlobal: [number, number] | null = null;

        chavesSessoes.forEach((sId, sIdx) => {
          const pontosSessaoRaw = sessoesMap.get(sId)!;
          const pontosSessao = RouteMatchingService.extrairPontosValidosTrajeto(pontosSessaoRaw);
          if (pontosSessao.length === 0) return;

          const pInicio = pontosSessao[0];
          const pFim = pontosSessao[pontosSessao.length - 1];
          const coordIni: [number, number] = [Number(pInicio.latitude), Number(pInicio.longitude)];
          const coordFim: [number, number] = [Number(pFim.latitude), Number(pFim.longitude)];

          if (!primeiroPontoValidoGlobal) {
            primeiroPontoValidoGlobal = coordIni;
          }

          // Garante ligação visual limpa caso o snap OSRM tenha deslocado a ponta em até 250m do ponto válido de início/fim
          const segsDaSessao = segmentosProcessados.filter(seg =>
            (seg.sessaoId ? String(seg.sessaoId) : 'sem_sessao') === sId || (!temMultiplasSessoes && segmentosProcessados.length > 0)
          );
          if (segsDaSessao.length > 0) {
            const primSeg = segsDaSessao[0].coordenadas;
            const ultSeg = segsDaSessao[segsDaSessao.length - 1].coordenadas;
            if (primSeg && primSeg.length > 0) {
              const gapIni = calcularDistanciaMetros(coordIni[0], coordIni[1], primSeg[0][0], primSeg[0][1]);
              if (gapIni > 2 && gapIni <= 250) {
                L.polyline([coordIni, primSeg[0]], { color: '#0284c7', weight: 4.5, opacity: 0.9, lineCap: 'round' }).addTo(routeLayerGroup);
              }
            }
            if (pontosSessao.length > 1 && ultSeg && ultSeg.length > 0) {
              const pontaFim = ultSeg[ultSeg.length - 1];
              const gapFim = calcularDistanciaMetros(coordFim[0], coordFim[1], pontaFim[0], pontaFim[1]);
              if (gapFim > 2 && gapFim <= 250) {
                L.polyline([pontaFim, coordFim], { color: '#0284c7', weight: 4.5, opacity: 0.9, lineCap: 'round' }).addTo(routeLayerGroup);
              }
            }
          }

          // Marcador de Início da Corrida (Bolinha minimalista verde exatamente na 1ª coordenada válida)
          const horaIniLocal = formatarDataHoraLocal(pInicio.capturado_em || pInicio.data_hora_gps || pInicio.data_hora);

          const mInicio = L.circleMarker(coordIni, {
            radius: 6,
            color: '#FFFFFF',
            fillColor: '#10B981',
            weight: 2,
            fillOpacity: 1
          });
          mInicio.bindPopup(`
            <div style="font-family: sans-serif; font-size: 12px; color: #0f172a; padding: 2px;">
              <strong style="color: #059669; font-size: 13px;">🟢 Início da Corrida ${temMultiplasSessoes ? `(${sIdx + 1})` : ''}</strong><br/>
              <b>Data/Hora:</b> ${horaIniLocal.dataFormatada} ${horaIniLocal.horaFormatada}<br/>
              <b>Velocidade:</b> ${Math.round(Number(pInicio.velocidade || 0))} km/h
            </div>
          `);
          mInicio.addTo(routeLayerGroup);
          todasCoordenadas.push(coordIni);

          // Marcador de Finalizado da Corrida (Bolinha minimalista vermelha exatamente na última coordenada válida)
          if (pontosSessao.length > 1) {
            const horaFimLocal = formatarDataHoraLocal(pFim.capturado_em || pFim.data_hora_gps || pFim.data_hora);

            const mFim = L.circleMarker(coordFim, {
              radius: 6,
              color: '#FFFFFF',
              fillColor: '#EF4444',
              weight: 2,
              fillOpacity: 1
            });
            mFim.bindPopup(`
              <div style="font-family: sans-serif; font-size: 12px; color: #0f172a; padding: 2px;">
                <strong style="color: #dc2626; font-size: 13px;">🔴 Fim da Corrida ${temMultiplasSessoes ? `(${sIdx + 1})` : ''}</strong><br/>
                <b>Data/Hora:</b> ${horaFimLocal.dataFormatada} ${horaFimLocal.horaFormatada}<br/>
                <b>Velocidade:</b> ${Math.round(Number(pFim.velocidade || 0))} km/h
              </div>
            `);
            mFim.addTo(routeLayerGroup);
            todasCoordenadas.push(coordFim);
          }
        });

        // 3. Marcador interativo do Veículo em Reprodução
        const pontoPartidaCoord: [number, number] = primeiroPontoValidoGlobal
          ? primeiroPontoValidoGlobal
          : primeiroPonto
            ? [primeiroPonto[0], primeiroPonto[1]]
            : [Number(historico[0].latitude), Number(historico[0].longitude)];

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

        activeMarkerRef.current = L.marker(pontoPartidaCoord, {
          icon: iconAtual,
          zIndexOffset: 1000
        }).addTo(routeLayerGroup);

        // Ajusta o enquadramento do mapa aos pontos retornados
        const pontosParaBounds = todasCoordenadas.length > 0
          ? todasCoordenadas
          : historico.map(p => [Number(p.latitude), Number(p.longitude)] as [number, number]);

        if (pontosParaBounds.length > 0) {
          const bounds = L.latLngBounds(pontosParaBounds);
          map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
        }

        if (!cancelado && mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize();
        }
      } catch (err) {
        console.warn('[HistoricoRotas] Fallback para polilinha simples devido a:', err);
        if (cancelado) return;
        routeLayerGroup.clearLayers();

        // Desenha a polilinha das coordenadas válidas filtradas (sem saltos espúrios) com suavização Catmull-Rom
        const coordsBrutas: [number, number][] = RouteMatchingService.extrairPontosValidosTrajeto(historico || [])
          .map(p => [Number(p.latitude), Number(p.longitude)]);

        if (coordsBrutas.length > 0) {
          const coordsParaSuavizar = coordsBrutas.map(c => ({ lat: c[0], lng: c[1] }));
          const coordsSuavizadas = SnapToRoadService.densificarESuavizar(coordsParaSuavizar, 16, 5);
          const coordsRender: [number, number][] = coordsSuavizadas.map(p => [p.lat, p.lng]);

          L.polyline(coordsRender, { color: '#0284c7', weight: 5, opacity: 0.9, lineCap: 'round', lineJoin: 'round' }).addTo(routeLayerGroup);

          L.circleMarker(coordsBrutas[0], {
            radius: 6,
            color: '#FFFFFF',
            fillColor: '#10B981',
            weight: 2,
            fillOpacity: 1
          }).bindPopup('Início da Corrida').addTo(routeLayerGroup);

          if (coordsBrutas.length > 1) {
            L.circleMarker(coordsBrutas[coordsBrutas.length - 1], {
              radius: 6,
              color: '#FFFFFF',
              fillColor: '#EF4444',
              weight: 2,
              fillOpacity: 1
            }).bindPopup('Fim da Corrida').addTo(routeLayerGroup);
          }

          map.fitBounds(L.latLngBounds(coordsBrutas), { padding: [50, 50], maxZoom: 16 });
        }
      }
    };

    renderizarRotaComOSRM();

    return () => {
      cancelado = true;
    };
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

  const veiculoAtual = veiculosDoTenant.find(v => String(v.id) === String(veiculoId));
  const sessaoSel = (sessaoSelecionadaId && sessaoSelecionadaId !== 'todas')
    ? sessoes.find(s => String(s.id) === String(sessaoSelecionadaId)) || null
    : null;

  // Parâmetros de Parada e Ociosidade customizados por Tenant
  const tempoMinParadaMs = Math.max(1, Number(tenantAtual?.tempo_min_parada_min || 3)) * 60000;
  const raioParadaMetros = Math.max(5, Number(tenantAtual?.raio_parada_metros || 25));
  const velParadoCorte = Math.max(0.5, Number(tenantAtual?.velocidade_parado_kmh || 2.0));

  const paradasBase = useMemo(() => {
    if (!Array.isArray(historico) || historico.length === 0) return [];
    try {
      return detectarParadas(historico, raioParadaMetros, tempoMinParadaMs, velParadoCorte);
    } catch (e) {
      console.warn('[HistoricoRotas] Erro ao detectar paradas:', e);
      return [];
    }
  }, [historico, raioParadaMetros, tempoMinParadaMs, velParadoCorte]);

  // Cálculo síncrono unificado (FONTE ÚNICA compartilhada com o Dossiê PDF)
  const resumoCorrida = useMemo(() => {
    const sessoesRecorte = (sessaoSelecionadaId && sessaoSelecionadaId !== 'todas')
      ? (sessaoSel ? [sessaoSel] : [])
      : sessoes;
    const tempoParadoTotalMin = paradasBase.reduce((acc, p) => acc + (p.duracaoMin || 0), 0);

    const consolidado = calcularResumoConsolidadoCorrida({
      pontos: Array.isArray(historico) ? historico : [],
      veiculo: veiculoAtual,
      sessoes: sessoesRecorte,
      sessaoSelecionadaId,
      tempoParadoParadasMin: tempoParadoTotalMin
    });

    return {
      distanciaKm: consolidado.distanciaKm,
      velocidadeMaxima: consolidado.velocidadeMaximaKmH,
      duracaoTurno: consolidado.duracaoTurnoTexto,
      tempoTransitoMin: consolidado.tempoTransitoMin,
      tempoParadoMin: consolidado.tempoParadoMin,
      tempoSemSinalMin: consolidado.tempoSemSinalMin,
      litrosGastos: consolidado.litrosConsumidos,
      custoGasto: consolidado.custoTotal,
      mediaKmL: consolidado.consumoMedioKml,
      precoLitro: consolidado.precoLitro,
      tipoApuracao: consolidado.tipoApuracao
    };
  }, [historico, veiculoAtual, paradasBase, sessaoSelecionadaId, sessoes, sessaoSel]);

  const {
    distanciaKm,
    tempoTransitoMin,
    tempoParadoMin,
    tempoSemSinalMin,
    litrosGastos,
    custoGasto,
    mediaKmL,
    precoLitro,
    tipoApuracao
  } = resumoCorrida;
  const pontoAtual = historico[pontoIdx] || null;

  // Marcadores amarelos numerados das paradas intermediárias no mapa principal
  useEffect(() => {
    const layer = paradasLayerRef.current;
    if (!layer || typeof window === 'undefined' || !L || !L.divIcon) return;
    layer.clearLayers();

    const getIconeParado = (num: number) => L.divIcon({
      className: 'marker-parado-badge',
      html: `<div style="background:#facc15;color:#422006;padding:3px 8px;border-radius:9999px;border:2px solid #fff;font-weight:900;font-size:10px;white-space:nowrap;box-shadow:0 4px 10px rgba(0,0,0,0.4);text-transform:uppercase;">Parado ${num}</div>`,
      iconSize: [75, 24],
      iconAnchor: [37, 12]
    });

    // No Modo B: suprime pinos de "PARADO" no mapa se a viatura estiver com motor ligado (ignicao: true e rpm > 0)
    // O Modo B encerra por corte de ignição, logo paradas em trânsito com motor em funcionamento não geram pinos de parado.
    const paradasParaExibir = paradasBase.filter(p => {
      if (p.numero === null) return false;
      if (modoOperacaoSistema === 'modo_b') {
        const ptParada = historico.find(pt => Math.abs(Number(pt.latitude) - p.lat) < 0.0005 && Math.abs(Number(pt.longitude) - p.lng) < 0.0005);
        const ignicaoAtiva = Boolean(ptParada?.ignicao);
        const rpmAtivo = Number(ptParada?.rpm || 0) > 0;
        if (ignicaoAtiva && rpmAtivo) {
          return false;
        }
      }
      return true;
    });

    paradasParaExibir.forEach(p => {
      const end = enderecos[chaveCoord(p.lat, p.lng)] || 'Localizando endereço...';
      L.marker([p.lat, p.lng], { icon: getIconeParado(p.numero as number), zIndexOffset: 500 })
        .bindPopup(`
          <div style="font-family: sans-serif; font-size: 12px; color: #0f172a; padding: 2px;">
            <strong style="color:#a16207;">🟡 Parado ${p.numero}</strong><br/>
            <b>Início:</b> ${fmtHora(p.inicioMs)}<br/>
            <b>Duração:</b> ${fmtDuracao(p.duracaoMin)}<br/>
            <b>Local:</b> ${end}
          </div>
        `)
        .addTo(layer);
    });
  }, [paradasBase, enderecos, modoOperacaoSistema, historico]);

  // Recuperação Confiável dos Dados do Condutor sem '---' ou '—'
  const recuperarDadosCondutor = (
    diaPontos: HistoricoPosicao[],
    diaSessoes: RelatorioSessao[]
  ) => {
    // 1. Condutor selecionado explicitamente na barra de filtros
    let condutor = (motoristas || []).find(m => String(m.id) === String(motoristaFiltroId));

    // 2. Condutor vinculado às sessões deste dia
    if (!condutor && diaSessoes.length > 0) {
      const sessaoComMotorista = diaSessoes.find(s => s.motorista_id || s.motorista_nome);
      if (sessaoComMotorista?.motorista_id) {
        condutor = (motoristas || []).find(m => String(m.id) === String(sessaoComMotorista.motorista_id));
      }
      if (!condutor && sessaoComMotorista?.motorista_nome) {
        return {
          nome: sessaoComMotorista.motorista_nome,
          cpf: sessaoComMotorista.motorista_cpf || 'Conforme Matrícula Funcional',
          cnh: sessaoComMotorista.motorista_cnh || 'Habilitação Operacional Válida',
          lotacao: sessaoComMotorista.motorista_departamento_nome || 'Secretaria / Setor Operacional',
          foto: sessaoComMotorista.motorista_foto_url || null
        };
      }
    }

    // 3. Condutor encontrado em dados_extras_json dos pontos de telemetria deste dia
    if (!condutor) {
      for (const p of diaPontos) {
        let ex: any = p.dados_extras_json;
        if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch { ex = null; } }
        if (ex?.motorista_id) {
          condutor = (motoristas || []).find(m => String(m.id) === String(ex.motorista_id));
          if (condutor) break;
        }
      }
    }

    // 4. Condutor padrão ou ativo da viatura
    if (!condutor && veiculoAtual) {
      const mid = veiculoAtual.motorista_ativo_id || veiculoAtual.motorista_id;
      if (mid) {
        condutor = (motoristas || []).find(m => String(m.id) === String(mid));
      }
    }

    // 5. Fallback institucional completo (NUNCA '---' ou '—')
    return {
      nome: condutor?.nome || veiculoAtual?.motorista_ativo_nome || veiculoAtual?.motorista?.nome || 'Servidor / Condutor Designado',
      cpf: condutor?.cpf || 'Conforme Matrícula Funcional',
      cnh: condutor?.cnh_numero || 'Habilitação Operacional Válida',
      lotacao: condutor?.departamento_nome || condutor?.secretaria_nome || condutor?.departamento?.nome || veiculoAtual?.departamento?.nome || 'Secretaria / Setor Operacional',
      foto: condutor?.foto_url || veiculoAtual?.motorista?.foto_url || null
    };
  };

  // Emite o Dossiê Operacional respeitando a regra estrita "1 corrida por relatório":
  // - Quando 1 corrida está selecionada (ou passada por parâmetro): gera 1 relatório individual A4 exclusivo daquela corrida,
  //   jamais misturando pontos, horários, consumo, ECU ou mapa de outros turnos.
  // - Quando 'todas' está selecionado: gera 1 folha A4 isolada por corrida + 1 folha de fechamento consolidado.
  const emitirDossie = async (sessaoAlvoExplicita?: string) => {
    const alvoSessaoId = (typeof sessaoAlvoExplicita === 'string' && sessaoAlvoExplicita.trim())
      ? sessaoAlvoExplicita.trim()
      : sessaoSelecionadaId;

    if (historico.length === 0 && sessoes.length === 0) {
      alert('Nenhum dado ou trajeto encontrado para o período e viatura selecionados.');
      return;
    }

    setPreparandoDossie(true);

    try {
      const ehRelatorioCorridaUnica = Boolean(alvoSessaoId && alvoSessaoId !== 'todas');
      let baseHistoricoParaDossie = historico;

      // Se houver corrida específica selecionada no Supabase (não 'todas' e não trecho sintético),
      // garante carga completa e exclusiva de pontos daquela única sessao_id
      if (ehRelatorioCorridaUnica && !String(alvoSessaoId).startsWith('trecho_')) {
        const historicoJaCorresponde = String(historicoSessaoId) === String(alvoSessaoId) && historico.length > 0;
        if (isSupabaseConfigured && supabase) {
          const posicoesSessao = await buscarTodosPontosPaginadosSupabase(client =>
            client
              .from('historico_posicoes')
              .select('*')
              .eq('sessao_id', String(alvoSessaoId))
              .order('capturado_em', { ascending: true })
              .order('criado_em', { ascending: true }),
            1000
          );

          if (posicoesSessao && posicoesSessao.length > 0 && (!historicoJaCorresponde || posicoesSessao.length > baseHistoricoParaDossie.length)) {
            baseHistoricoParaDossie = posicoesSessao
              .map((p: any): HistoricoPosicao => ({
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
                temperatura_motor: p.temperatura_motor !== null && p.temperatura_motor !== undefined ? Number(p.temperatura_motor) : undefined,
                rpm: p.rpm !== null && p.rpm !== undefined ? Number(p.rpm) : undefined,
                tensao_bateria: p.tensao_bateria !== null && p.tensao_bateria !== undefined ? Number(p.tensao_bateria) : undefined,
                odometro: Number(p.odometro_km || p.odometro || 0),
                distancia_percorrida_m: p.distancia_percorrida_m !== null && p.distancia_percorrida_m !== undefined ? Number(p.distancia_percorrida_m) : undefined,
                fonte_dado: p.evento_tipo === 'TRACKING' ? 'obd_bluetooth' : (p.fonte_dado || 'celular'),
                precisao_gps: p.precisao_gps ? Number(p.precisao_gps) : undefined,
                capturado_em: p.capturado_em || p.criado_em,
                data_hora: p.capturado_em || p.criado_em || new Date().toISOString(),
                data_hora_gps: p.capturado_em || p.criado_em,
                data_hora_servidor: p.criado_em,
                dados_extras_json: p.dados_extras_json || {}
              }))
              .filter(p => {
                const lat = Number(p.latitude);
                const lng = Number(p.longitude);
                return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
              });
            baseHistoricoParaDossie = deduplicarPontosHistorico(baseHistoricoParaDossie);
          }
        }
      }

      // 1. Separação estrita por corrida / sessão (1 corrida por página + última página de Total Geral e Assinaturas)
      const { inicio: dIniFiltro, fim: dFimFiltro } = obterIntervaloDatas();
      const listaTrechos: { idTrecho: string; dYmd: string; iniciadoMs: number; pontos: HistoricoPosicao[]; sessoes: RelatorioSessao[] }[] = [];

      if (ehRelatorioCorridaUnica) {
        const sessAlvo = sessoes.find(s => String(s.id) === String(alvoSessaoId)) || null;
        // Isola RIGOROSAMENTE os pontos desta corrida única (NUNCA mistura pontos de outros turnos)
        const ptsExclusivosCorrida = filtrarPontosDaCorrida(baseHistoricoParaDossie, sessAlvo, alvoSessaoId);

        const dataRef = sessAlvo?.iniciado_em
          ? (formatarDataHoraLocal(String(sessAlvo.iniciado_em)).dataIsoLocal || extrairDataSegura(String(sessAlvo.iniciado_em)))
          : (ptsExclusivosCorrida[0]
            ? (formatarDataHoraLocal(String(ptsExclusivosCorrida[0].capturado_em || ptsExclusivosCorrida[0].data_hora_gps || ptsExclusivosCorrida[0].data_hora)).dataIsoLocal || dIniFiltro)
            : dIniFiltro);

        const iniMs = sessAlvo?.iniciado_em
          ? parseTs(sessAlvo.iniciado_em)
          : (ptsExclusivosCorrida[0] ? parseTs(ptsExclusivosCorrida[0].capturado_em || ptsExclusivosCorrida[0].data_hora_gps || ptsExclusivosCorrida[0].data_hora) : 0);

        listaTrechos.push({
          idTrecho: String(alvoSessaoId),
          dYmd: dataRef,
          iniciadoMs: isNaN(iniMs) ? 0 : iniMs,
          pontos: ptsExclusivosCorrida,
          sessoes: sessAlvo ? [sessAlvo] : []
        });
      } else {
        // Modo período: respeita rigorosamente o intervalo de datas e motorista selecionados,
        // reconstruindo corridas a partir dos pontos se sessoes_viatura estiver vazia ou incompleta.
        const idsSessoes = new Set(sessoes.map(s => String(s.id)));
        const pontosOrfaos = baseHistoricoParaDossie.filter(p => {
          const sid = p.sessao_id !== null && p.sessao_id !== undefined ? String(p.sessao_id).trim() : '';
          return !sid || sid === 'sem_sessao' || !idsSessoes.has(sid);
        });
        const derivadasComplementares = pontosOrfaos.length > 0 ? derivarCorridasDePontos(pontosOrfaos, veiculoId) : [];

        const mapaUnico = new Map<string, RelatorioSessao>();
        sessoes.forEach(s => mapaUnico.set(String(s.id), s));
        derivadasComplementares.forEach(d => {
          if (!mapaUnico.has(String(d.id))) mapaUnico.set(String(d.id), d);
        });

        const sessoesLista = Array.from(mapaUnico.values());

        if (sessoesLista.length > 0) {
          sessoesLista.forEach((s) => {
            // Validação estrita do filtro de motorista
            if (motoristaFiltroId && motoristaFiltroId !== 'todos' && s.motorista_id && String(s.motorista_id) !== String(motoristaFiltroId)) {
              return;
            }
            const sId = String(s.id);
            const ptsDaSessao = filtrarPontosDaCorrida(baseHistoricoParaDossie, s, sId);
            const dataReferencia = s.iniciado_em
              ? (formatarDataHoraLocal(String(s.iniciado_em)).dataIsoLocal || extrairDataSegura(String(s.iniciado_em)))
              : (ptsDaSessao[0]
                ? (formatarDataHoraLocal(String(ptsDaSessao[0].capturado_em || ptsDaSessao[0].data_hora_gps || ptsDaSessao[0].data_hora)).dataIsoLocal || dIniFiltro)
                : dIniFiltro);

            // Validação estrita do intervalo de datas selecionado
            if (dataReferencia && dIniFiltro && dFimFiltro && (dataReferencia < dIniFiltro || dataReferencia > dFimFiltro)) {
              return;
            }

            const iniMs = s.iniciado_em
              ? parseTs(s.iniciado_em)
              : (ptsDaSessao[0] ? parseTs(ptsDaSessao[0].capturado_em || ptsDaSessao[0].data_hora_gps || ptsDaSessao[0].data_hora) : 0);

            listaTrechos.push({
              idTrecho: sId,
              dYmd: dataReferencia,
              iniciadoMs: isNaN(iniMs) ? 0 : iniMs,
              pontos: ptsDaSessao,
              sessoes: [s]
            });
          });
        } else if (baseHistoricoParaDossie.length > 0) {
          listaTrechos.push({
            idTrecho: `corrida-${dIniFiltro}`,
            dYmd: dIniFiltro,
            iniciadoMs: parseTs(baseHistoricoParaDossie[0].capturado_em || baseHistoricoParaDossie[0].data_hora_gps || baseHistoricoParaDossie[0].data_hora) || 0,
            pontos: baseHistoricoParaDossie,
            sessoes: []
          });
        }

        // Ordena cronologicamente (da primeira corrida do período até a mais recente)
        listaTrechos.sort((a, b) => a.iniciadoMs - b.iniciadoMs);
      }

      if (listaTrechos.length === 0) {
        alert('Nenhuma corrida encontrada estritamente dentro do período e motorista selecionados.');
        return;
      }

      const listaDias: DossieDadosDia[] = [];
      const totalCorridasTrechos = listaTrechos.length;
      const totalFolhasDossie = totalCorridasTrechos + 1;

      for (let idx = 0; idx < totalCorridasTrechos; idx++) {
        const itemTrecho = listaTrechos[idx];
        const dYmd = itemTrecho.dYmd;
        const ptsDia = itemTrecho.pontos;
        const sessDia = itemTrecho.sessoes;

        // Ordena pontos da corrida cronologicamente e extrai pontos válidos (mesma base dos marcadores Início/Fim)
        ptsDia.sort((a, b) => parseTs(a.capturado_em || a.data_hora_gps || a.data_hora) - parseTs(b.capturado_em || b.data_hora_gps || b.data_hora));
        const ptsValidosDia = RouteMatchingService.extrairPontosValidosTrajeto(ptsDia);

        // Paradas do dia utilizando parametrização do tenant
        const paradasDia = detectarParadas(ptsDia, raioParadaMetros, tempoMinParadaMs, velParadoCorte);
        const paradoMinAuditado = paradasDia.reduce((acc, p) => acc + (p.duracaoMin || 0), 0);

        // Geocodificação reversa de origem e destino baseada exatamente na 1ª e última coordenada válida
        let origemStr = sessDia[0]?.origem_nome || 'Localização de saída';
        let destinoStr = sessDia[0]?.destino_nome || 'Localização de chegada';
        let coordInicioStr: string | undefined;
        let coordFimStr: string | undefined;

        // Fallback de coordenadas gravadas na polilinha da sessão quando historico_posicoes vier vazio
        let coordsPolilinhaSessao: [number, number][] = [];
        if (ptsValidosDia.length === 0 && sessDia[0]?.trajeto_polilinha) {
          try {
            const rawPoly = typeof sessDia[0].trajeto_polilinha === 'string'
              ? JSON.parse(sessDia[0].trajeto_polilinha)
              : sessDia[0].trajeto_polilinha;
            if (Array.isArray(rawPoly)) {
              coordsPolilinhaSessao = rawPoly
                .map((c: any) => (Array.isArray(c) && c.length >= 2 ? [Number(c[0]), Number(c[1])] : [Number(c?.lat), Number(c?.lng)]) as [number, number])
                .filter(c => !isNaN(c[0]) && !isNaN(c[1]) && (c[0] !== 0 || c[1] !== 0));
            }
          } catch {}
        }

        const coordPrimaria: [number, number] | null = ptsValidosDia.length > 0
          ? [Number(ptsValidosDia[0].latitude), Number(ptsValidosDia[0].longitude)]
          : (coordsPolilinhaSessao.length > 0 ? coordsPolilinhaSessao[0] : null);
        const coordFinal: [number, number] | null = ptsValidosDia.length > 1
          ? [Number(ptsValidosDia[ptsValidosDia.length - 1].latitude), Number(ptsValidosDia[ptsValidosDia.length - 1].longitude)]
          : (coordsPolilinhaSessao.length > 1 ? coordsPolilinhaSessao[coordsPolilinhaSessao.length - 1] : coordPrimaria);

        if (coordPrimaria) {
          const [la, lo] = coordPrimaria;
          coordInicioStr = `${la.toFixed(5)}, ${lo.toFixed(5)}`;
          const c = enderecos[chaveCoord(la, lo)];
          if (c) {
            origemStr = c;
          } else {
            try {
              origemStr = await resolverNomeRua(la, lo);
              setEnderecos(prev => ({ ...prev, [chaveCoord(la, lo)]: origemStr }));
            } catch (e) {
              origemStr = `${la.toFixed(5)}, ${lo.toFixed(5)}`;
            }
          }
        }

        if (coordFinal) {
          const [la, lo] = coordFinal;
          coordFimStr = `${la.toFixed(5)}, ${lo.toFixed(5)}`;
          if (coordPrimaria && calcularDistanciaMetros(coordPrimaria[0], coordPrimaria[1], la, lo) < 2) {
            destinoStr = origemStr;
          } else {
            const c = enderecos[chaveCoord(la, lo)];
            if (c) {
              destinoStr = c;
            } else {
              try {
                destinoStr = await resolverNomeRua(la, lo);
                setEnderecos(prev => ({ ...prev, [chaveCoord(la, lo)]: destinoStr }));
              } catch (e) {
                destinoStr = `${la.toFixed(5)}, ${lo.toFixed(5)}`;
              }
            }
          }
        }

        // Processamento da geometria do trajeto na malha viária/suavização (mesmo pipeline do painel)
        let segmentosRotaDia: RouteSegment[] = [];
        let coordenadasTrajetoDia: [number, number][] = [];
        const coordsBrutasDia: [number, number][] = ptsValidosDia.length > 0
          ? ptsValidosDia.map(p => [Number(p.latitude), Number(p.longitude)] as [number, number])
          : coordsPolilinhaSessao;

        if (coordsBrutasDia.length >= 2) {
          try {
            const segs = ptsDia.length >= 2 ? await RouteMatchingService.processarTrajetoCompleto(ptsDia) : [];
            if (Array.isArray(segs) && segs.length > 0) {
              segmentosRotaDia = segs.map(seg => {
                const coordsValidas = (seg?.coordenadas || []).filter(
                  (c: any) => Array.isArray(c) && c.length >= 2 && !isNaN(Number(c[0])) && !isNaN(Number(c[1])) && (Number(c[0]) !== 0 || Number(c[1]) !== 0)
                ) as [number, number][];
                if (seg.tipo !== 'rua' && coordsValidas.length >= 2) {
                  const suav = SnapToRoadService.densificarESuavizar(
                    coordsValidas.map(c => ({ lat: c[0], lng: c[1] })),
                    16,
                    5
                  );
                  return {
                    ...seg,
                    coordenadas: suav.length >= 2 ? suav.map(p => [p.lat, p.lng] as [number, number]) : coordsValidas
                  };
                }
                return { ...seg, coordenadas: coordsValidas };
              });
              segmentosRotaDia.forEach(s => {
                if (s.coordenadas.length >= 2) {
                  s.coordenadas.forEach(c => coordenadasTrajetoDia.push(c));
                }
              });
            }
          } catch (errMatchDossie) {
            console.warn('[HistoricoRotas] Fallback de matching no dossiê:', errMatchDossie);
          }

          if (coordenadasTrajetoDia.length < 2 && coordsBrutasDia.length >= 2) {
            try {
              const ajustadas = await SnapToRoadService.ajustarNaMalhaViaria(
                coordsBrutasDia.map(c => ({ lat: c[0], lng: c[1] }))
              );
              if (ajustadas && ajustadas.length >= 2) {
                coordenadasTrajetoDia = ajustadas.map(p => [p.lat, p.lng] as [number, number]);
              }
            } catch {}
            if (coordenadasTrajetoDia.length < 2) {
              const suav = SnapToRoadService.densificarESuavizar(
                coordsBrutasDia.map(c => ({ lat: c[0], lng: c[1] })),
                16,
                5
              );
              coordenadasTrajetoDia = suav.length >= 2
                ? suav.map(p => [p.lat, p.lng] as [number, number])
                : coordsBrutasDia;
            }
          }
        } else if (coordsBrutasDia.length === 1) {
          coordenadasTrajetoDia = coordsBrutasDia;
        }

        // FONTE ÚNICA DE MÉTRICAS: exatamente o mesmo motor usado na tela de Histórico de Trajetos
        const resumoDia = calcularResumoConsolidadoCorrida({
          pontos: ptsDia,
          veiculo: veiculoAtual,
          sessoes: sessDia,
          sessaoSelecionadaId: itemTrecho.idTrecho,
          tempoParadoParadasMin: paradoMinAuditado
        });

        const distKm = resumoDia.distanciaKm;
        const consumoKmlDia = resumoDia.consumoMedioKml;
        const precoLitroDia = resumoDia.precoLitro;
        const litrosDia = resumoDia.litrosConsumidos;
        const custoDia = resumoDia.custoTotal;
        const tipoApuracaoDia = resumoDia.tipoApuracao;
        const paradoMin = resumoDia.tempoParadoMin;
        const transitoMin = resumoDia.tempoTransitoMin;
        const vMax = resumoDia.velocidadeMaximaKmH;

        const tPrim = ptsValidosDia.length
          ? parseTs(ptsValidosDia[0].capturado_em || ptsValidosDia[0].data_hora_gps || ptsValidosDia[0].data_hora)
          : (ptsDia.length ? parseTs(ptsDia[0].capturado_em || ptsDia[0].data_hora_gps || ptsDia[0].data_hora) : NaN);
        const tUlt = ptsValidosDia.length
          ? parseTs(ptsValidosDia[ptsValidosDia.length - 1].capturado_em || ptsValidosDia[ptsValidosDia.length - 1].data_hora_gps || ptsValidosDia[ptsValidosDia.length - 1].data_hora)
          : (ptsDia.length ? parseTs(ptsDia[ptsDia.length - 1].capturado_em || ptsDia[ptsDia.length - 1].data_hora_gps || ptsDia[ptsDia.length - 1].data_hora) : NaN);

        const partesData = safeSplitLocal(dYmd, '-');
        const dataExtenso = partesData.length === 3 
          ? `${partesData[2]}/${partesData[1]}/${partesData[0]}` 
          : dYmd;

        const inicioMs = !isNaN(tPrim) ? tPrim : (sessDia[0] ? parseTs(sessDia[0].iniciado_em) : NaN);
        const fimSessaoStr = sessDia[sessDia.length - 1]?.finalizado_em || (sessDia[sessDia.length - 1] as any)?.encerrado_em;
        const fimMs = !isNaN(tUlt)
          ? tUlt
          : (fimSessaoStr ? parseTs(fimSessaoStr) : inicioMs);

        const inicioFormatado = !isNaN(inicioMs) ? fmtDataHora(inicioMs) : `${dataExtenso} —`;
        const fimFormatado = !isNaN(fimMs)
          ? fmtDataHora(fimMs)
          : (sessDia[0]?.status === 'ativo' ? 'Em andamento' : inicioFormatado);

        const {
          disponivel: ecuDisponivel,
          origemCelular: ecuOrigemCelular,
          tempMax,
          rpmMax,
          rpmMedio,
          tensaoMin,
          tensaoMedia,
          nivelCombustivel,
          mafMedio,
          superaquecimento
        } = resumoDia.ecu;

        const sessRef = sessDia[0] 
          ? (String(sessDia[0].id).startsWith('trecho_') ? `Trecho #${idx + 1}` : `Sessão #${sessDia[0].id}`)
          : `Registro de Telemetria Contínua`;

        const dadosCondutor = recuperarDadosCondutor(ptsDia, sessDia);

        listaDias.push({
          dataYmd: dYmd,
          dataExtenso,
          diaNumero: idx + 1,
          totalDias: totalFolhasDossie,
          tenantNome: sessDia[0]?.tenant_nome || tenantAtual?.nome_fantasia || tenantAtual?.razao_social || tenantAtual?.nome || 'Entidade Gestora da Frota',
          tenantLogo: sessDia[0]?.tenant_logo_url || tenantAtual?.logo_url || null,
          emitidoEm: new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
          emitidoPor: usuarioAtual?.nome || 'Gestor Responsável',
          sessaoRef: sessRef,
          origem: origemStr,
          destino: destinoStr,
          coordInicio: coordInicioStr,
          coordFim: coordFimStr,
          motorista: dadosCondutor,
          viatura: {
            placa: sessDia[0]?.veiculo_placa || veiculoAtual?.placa || 'Sem placa',
            modelo: montarModelo(
              sessDia[0]?.veiculo_marca || veiculoAtual?.marca,
              sessDia[0]?.veiculo_modelo || veiculoAtual?.modelo
            ),
            ano: String(sessDia[0]?.veiculo_ano || veiculoAtual?.ano || '2024'),
            chassi: sessDia[0]?.veiculo_chassi || veiculoAtual?.chassi || 'Conforme Registro Geral',
            orgao: sessDia[0]?.veiculo_departamento_nome || veiculoAtual?.departamento?.nome || 'Gabinete / Secretaria',
            foto: sessDia[0]?.veiculo_foto_url || veiculoAtual?.foto_url || null,
            tipoCombustivel: (sessDia[0] as any)?.tipo_combustivel || veiculoAtual?.tipo_combustivel || null
          },
          inicio: inicioFormatado,
          fim: fimFormatado,
          duracaoTotalMin: resumoDia.duracaoTotalMin,
          duracaoRealTexto: resumoDia.duracaoTurnoTexto,
          distanciaKm: distKm,
          transitoMin,
          paradoMin,
          vMax,
          litrosConsumidos: litrosDia,
          custoTotalEstimado: custoDia,
          consumoMedioKml: consumoKmlDia,
          precoCombustivelAtual: precoLitroDia,
          litrosFinais: litrosDia,
          mediaKmLFinal: consumoKmlDia,
          tipoApuracao: tipoApuracaoDia,
          custoTotalCorrida: custoDia,
          precoLitro: precoLitroDia,
          metricasConsolidadas: {
            distanciaKm: distKm,
            tempoTransitoMin: transitoMin,
            tempoParadoMin: paradoMin,
            velocidadeMaximaKmH: vMax,
            velocidadeMediaKmH: transitoMin > 0 ? Number(((distKm / (transitoMin / 60))).toFixed(1)) : 0,
            consumoMedioKmL: consumoKmlDia,
            litrosConsumidos: litrosDia,
            custoTotalEstimado: custoDia,
            tempMotorMax: tempMax,
            rpmMaximo: rpmMax,
            tensaoBateriaMin: tensaoMin,
            alertaSuperaquecimento: superaquecimento
          },
          ecu: {
            disponivel: ecuDisponivel,
            origemCelular: ecuOrigemCelular,
            tempMax,
            rpmMax,
            rpmMedio,
            tensaoMin,
            tensaoMedia,
            nivelCombustivel,
            mafMedio,
            superaquecimento
          },
          historico: ptsDia,
          segmentosRota: segmentosRotaDia,
          coordenadasTrajeto: coordenadasTrajetoDia,
          tempoMinParadaMin: Math.round(tempoMinParadaMs / 60000),
          raioParadaMetros: raioParadaMetros,
          velocidadeParadoKmh: velParadoCorte,
          paradas: paradasDia.map(p => ({
            ...p,
            endereco: enderecos[chaveCoord(p.lat, p.lng)] || `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`
          }))
        });
      }

      setDossieDias(listaDias);
      setDossieAberto(true);
    } catch (err) {
      console.error('[HistoricoRotas] Erro ao montar dossiê multi-dias:', err);
      alert('Falha ao gerar o dossiê: ' + (err as any)?.message);
    } finally {
      setPreparandoDossie(false);
    }
  };

  const executarLimpeza = async () => {
    if (!targetTid) return;

    const confirmou = window.confirm(
      "Atenção SuperAdmin: Esta ação irá zerar permanentemente todo o histórico de posições e sessões no Supabase PostgreSQL. Deseja continuar?"
    );
    if (!confirmou) return;

    try {
      setLimpandoHistorico(true);
      const resultado = await supabaseApi.limparHistoricoTelemetriaDualEngine({
        veiculoId: escopoLimpeza === 'apenas_viatura' ? veiculoId : undefined,
        tenantId: targetTid,
        escopo: escopoLimpeza
      });

      const msgDetalhe = resultado.supabaseSuccess
        ? 'Histórico de telemetria zerado com sucesso no Supabase PostgreSQL.'
        : 'Histórico de telemetria processado localmente no SQLite.';

      setSucessoMsg(msgDetalhe);
      setModalLimparAberto(false);
      await carregarHistorico();
      if (veiculoId) {
        await carregarSessoes(veiculoId);
      }
      setTimeout(() => setSucessoMsg(null), 6000);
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
              Reprodução cronológica de rotas, telemetria de velocidade e ignição registradas no Supabase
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
      {/* Barra de Filtros de Gestão no Topo */}
      <div className="bg-slate-900/70 p-5 rounded-2xl border border-slate-800 backdrop-blur-md space-y-4">
        {/* Título & Identificação */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-xl">
              <History className="w-6 h-6 text-sky-400" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Histórico de Trajetos & Auditoria de Frota
              </h1>
              <p className="text-xs text-slate-400">
                Auditoria cronológica, trajetos por satélite e emissão de Dossiê Oficial de Bordo
              </p>
            </div>
          </div>

          {/* Botões de Ação Rápida no Topo */}
          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                pularProximoFetchSessaoRef.current = 'todas';
                setSessaoSelecionadaId('todas');
                setHistoricoSessaoId('');
                const carregadas = await carregarSessoes(veiculoId);
                await carregarHistorico(veiculoId, 'todas', carregadas);
              }}
              disabled={carregando}
              className="p-2.5 bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-300 hover:text-white rounded-xl border border-slate-700 transition-all cursor-pointer"
              title="Atualizar dados do Supabase"
            >
              <RefreshCw className={`w-4 h-4 ${carregando ? 'animate-spin text-sky-400' : ''}`} />
            </button>

            {isSuperAdmin && (
              <button
                onClick={() => setModalLimparAberto(true)}
                className="flex items-center gap-1.5 px-3 py-2 bg-red-600/15 hover:bg-red-600 text-red-400 hover:text-white rounded-xl border border-red-500/30 hover:border-red-500 text-xs font-bold transition-all shadow-md active:scale-95 cursor-pointer"
                title="Exclusivo SuperAdmin: Limpar ou zerar histórico de posições e sessões no Supabase"
              >
                <Trash2 className="w-4 h-4" />
                <span className="hidden sm:inline">Limpar Histórico</span>
              </button>
            )}
          </div>
        </div>

        {/* Linha de Controles: Viatura, Motorista, Período, Corrida/Turno e Botão Dossiê */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          {/* 1. Viatura */}
          <div className="lg:col-span-3 space-y-1">
            <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5 text-sky-400" /> Viatura:
            </label>
            <select
              value={veiculoId}
              onChange={e => {
                setVeiculoId(e.target.value);
                setPontoIdx(0);
                setReproduzindo(false);
              }}
              className="w-full bg-slate-950 text-white text-xs font-bold px-3 py-2.5 rounded-xl border border-slate-800 focus:border-sky-500 focus:outline-none cursor-pointer"
            >
              {veiculosDoTenant.map(v => (
                <option key={v.id} value={v.id}>
                  {v.placa} — {v.modelo}
                </option>
              ))}
            </select>
          </div>

          {/* 2. Motorista */}
          <div className="lg:col-span-2 space-y-1">
            <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-emerald-400" /> Motorista:
            </label>
            <select
              value={motoristaFiltroId}
              onChange={e => {
                setMotoristaFiltroId(e.target.value);
                setSessaoSelecionadaId('todas');
                setPontoIdx(0);
              }}
              className="w-full bg-slate-950 text-white text-xs font-bold px-3 py-2.5 rounded-xl border border-slate-800 focus:border-emerald-500 focus:outline-none cursor-pointer"
            >
              <option value="todos">Todos os Condutores</option>
              {motoristasDoTenant.map(m => (
                <option key={m.id} value={String(m.id)}>
                  {m.nome} ({m.cpf ? `CPF: ${m.cpf}` : 'Ativo'})
                </option>
              ))}
            </select>
          </div>

          {/* 3. Intervalo de Datas */}
          <div className="lg:col-span-2 space-y-1">
            <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-amber-400" /> Período:
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={dataInicio}
                onChange={e => {
                  setDataInicio(e.target.value);
                  setFiltroRapido('custom');
                  setSessaoSelecionadaId('todas');
                  setHistoricoSessaoId('');
                }}
                className="w-1/2 bg-slate-950 text-white text-[11px] font-bold px-2 py-2.5 rounded-xl border border-slate-800 focus:border-amber-500 focus:outline-none cursor-pointer"
                title="Data Inicial"
              />
              <span className="text-slate-500 text-[10px] font-bold">à</span>
              <input
                type="date"
                value={dataFim}
                onChange={e => {
                  setDataFim(e.target.value);
                  setFiltroRapido('custom');
                  setSessaoSelecionadaId('todas');
                  setHistoricoSessaoId('');
                }}
                className="w-1/2 bg-slate-950 text-white text-[11px] font-bold px-2 py-2.5 rounded-xl border border-slate-800 focus:border-amber-500 focus:outline-none cursor-pointer"
                title="Data Final"
              />
            </div>
          </div>

          {/* 4. Filtro Visual: CORRIDA / TURNO */}
          <div className="lg:col-span-3 space-y-1">
            <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-sky-400" /> CORRIDA / TURNO:
            </label>
            <select
              value={sessaoSelecionadaId}
              onChange={e => {
                setSessaoSelecionadaId(e.target.value);
                setPontoIdx(0);
                setReproduzindo(false);
              }}
              className="w-full bg-slate-950 text-white text-xs font-bold px-3 py-2.5 rounded-xl border border-slate-800 focus:border-sky-500 focus:outline-none cursor-pointer transition-all"
            >
              {sessoes && sessoes.length > 0 ? (
                <>
                  <option value="todas">
                    {dataInicio === dataFim
                      ? `Todas as Corridas do Dia (${sessoes.length})`
                      : `Todas as Corridas do Período (${sessoes.length})`}
                  </option>
                  {sessoes.map((s, idx) => {
                    const numCorrida = String(sessoes.length - idx).padStart(2, '0');
                    const dataStr = dataInicio !== dataFim && s?.iniciado_em
                      ? `${formatarDataHoraLocal(String(s.iniciado_em)).dataFormatada} • `
                      : '';
                    const iniHora = extrairHoraSegura(s?.iniciado_em);
                    const fimHora = s?.finalizado_em ? extrairHoraSegura(s.finalizado_em) : 'em andamento';
                    const kmVal = s?.distancia_km ?? (s as any)?.distancia_total_km;
                    const infoDist = kmVal !== undefined && kmVal !== null
                      ? ` (${formatarDistanciaDisplay(kmVal).textoCompleto})`
                      : '';
                    
                    let condutorNome = '';
                    if (s?.motorista_nome && typeof s.motorista_nome === 'string') {
                      const partesNome = safeSplitLocal(s.motorista_nome.trim(), ' ');
                      condutorNome = partesNome[0] ? ` • ${partesNome[0]}` : '';
                    }

                    return (
                      <option key={String(s?.id || `corrida-${idx}`)} value={String(s?.id || '')}>
                        Corrida {numCorrida} - {dataStr}{iniHora} até {fimHora}{infoDist}{condutorNome}
                      </option>
                    );
                  })}
                </>
              ) : (
                <option value="todas">Nenhuma corrida registrada neste período</option>
              )}
            </select>
          </div>

          {/* 5. Botão Destacado: Emitir Dossiê em PDF (1 corrida por relatório quando isolada) */}
          <div className="lg:col-span-2">
            <button
              onClick={() => emitirDossie()}
              disabled={carregando || preparandoDossie || (historico.length === 0 && sessoes.length === 0)}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-98 disabled:opacity-50 text-white rounded-xl border border-emerald-400/40 text-xs font-extrabold shadow-lg shadow-emerald-950/40 transition-all cursor-pointer"
              title={sessaoSelecionadaId !== 'todas'
                ? 'Emite o relatório individual A4 exclusivamente desta corrida selecionada'
                : 'Emite 1 folha A4 por corrida + resumo consolidado'}
            >
              <FileText className="w-4 h-4 flex-shrink-0" />
              <span>
                {preparandoDossie
                  ? 'Montando...'
                  : (sessaoSelecionadaId !== 'todas' ? '📄 PDF da Corrida' : '📄 Dossiê PDF')}
              </span>
            </button>
          </div>
        </div>

        {/* Botões Rápidos de Período e Resumo das Corridas */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/60">
          <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-500 px-2">Atalhos:</span>
            <button
              type="button"
              onClick={() => aplicarFiltroRapido('hoje')}
              className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                filtroRapido === 'hoje'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => aplicarFiltroRapido('ontem')}
              className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                filtroRapido === 'ontem'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Ontem
            </button>
            <button
              type="button"
              onClick={() => aplicarFiltroRapido('7dias')}
              className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                filtroRapido === '7dias'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Últimos 7 Dias
            </button>
            <button
              type="button"
              onClick={() => aplicarFiltroRapido('mes')}
              className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                filtroRapido === 'mes'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Este Mês
            </button>
          </div>

          {/* Indicador de Status do Filtro de Corrida */}
          <div className="flex items-center gap-2 text-xs">
            {sessaoSelecionadaId !== 'todas' ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400 font-bold">
                <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse"></span>
                Exibindo Corrida Isolada (#{sessaoSelecionadaId})
              </span>
            ) : (
              <span className="text-slate-400 font-medium">
                {sessoes.length > 0
                  ? `${sessoes.length} corrida(s) catalogada(s) no período`
                  : 'Nenhuma corrida registrada no período'}
              </span>
            )}
          </div>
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

      {/* Resumo da Viagem (Cards de Destaque com Métricas Auditadas) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* Distância Total Percorrida */}
        <div className="bg-slate-900/60 p-3.5 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Navigation className="w-4 h-4 text-sky-400" /> Distância
            </span>
          </div>
          {(() => {
            const distInfo = formatarDistanciaDisplay(distanciaKm);
            return (
              <div className="text-xl font-black font-mono text-white">
                {distInfo.valor} <span className="text-xs font-normal text-slate-400">{distInfo.unidade}</span>
              </div>
            );
          })()}
          <div className="text-[10px] text-slate-500 mt-1 truncate">Auditada via Haversine</div>
        </div>

        {/* Tempo em Trânsito */}
        <div className="bg-slate-900/60 p-3.5 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Gauge className="w-4 h-4 text-emerald-400" /> Trânsito
            </span>
          </div>
          <div className="text-xl font-black font-mono text-emerald-400">
            {fmtDuracao(tempoTransitoMin)}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 truncate">Velocidade &ge; 2 km/h</div>
        </div>

        {/* Tempo Parado */}
        <div className="bg-slate-900/60 p-3.5 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Clock className="w-4 h-4 text-amber-400" /> Parado
            </span>
          </div>
          <div className="text-xl font-black font-mono text-amber-400">
            {fmtDuracao(tempoParadoMin)}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 truncate">Ociosidade em trajeto</div>
        </div>

        {/* Combustível Gasto */}
        <div className="bg-slate-900/60 p-3.5 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Fuel className="w-4 h-4 text-cyan-400" /> Combustível
            </span>
            <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
              tipoApuracao.includes('ECU') || tipoApuracao.includes('OBD2')
                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                : 'bg-slate-800 text-slate-400 border border-slate-700'
            }`}>
              {tipoApuracao.includes('ECU') || tipoApuracao.includes('OBD2') ? 'ECU' : 'Est.'}
            </span>
          </div>
          <div className="text-xl font-black font-mono text-cyan-400">
            {formatarNumeroSeguro(litrosGastos, 2, '0,00')} <span className="text-xs font-normal text-slate-400">L</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-1 truncate">
            Média: {formatarNumeroSeguro(mediaKmL, 1, '12,0')} km/L
          </div>
        </div>

        {/* Custo Operacional */}
        <div className="bg-slate-900/60 p-3.5 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Coins className="w-4 h-4 text-yellow-400" /> Custo Operacional
            </span>
          </div>
          <div className="text-xl font-black font-mono text-yellow-400">
            R$ {formatarNumeroSeguro(custoGasto, 2, '0,00')}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 truncate">
            Base R$ {formatarNumeroSeguro(precoLitro, 2, '5,89')}/L {veiculoAtual?.tipo_combustivel ? `(${veiculoAtual.tipo_combustivel.toUpperCase()})` : ''}
          </div>
        </div>

        {/* Tempo sem Sinal */}
        <div className="bg-slate-900/60 p-3.5 rounded-2xl border border-slate-800">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span className="flex items-center gap-1.5 font-semibold text-slate-300">
              <Radio className="w-4 h-4 text-rose-400" /> Sem Sinal
            </span>
          </div>
          <div className="text-xl font-black font-mono text-rose-400">
            {fmtDuracao(tempoSemSinalMin)}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 truncate">Lacunas de telemetria</div>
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
              <span className="text-slate-300 font-medium">Início</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block"></span>
              <span className="text-slate-300 font-medium">Finalizado</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 inline-block"></span>
              <span className="text-slate-300 font-medium">Parado ({paradasBase.filter(p => p.numero !== null).length})</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="w-4 h-1 bg-[#0284c7] rounded inline-block"></span>
              <span className="text-slate-300 font-medium">Trajeto Supabase</span>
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
            <span className="text-xs font-mono font-bold text-sky-400">Consultando telemetria no Supabase...</span>
          </div>
        )}

        {/* Aviso se nenhum ponto estiver gravado */}
        {!carregando && (!historico || historico.length === 0) && (
          <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-sm z-[1001] flex flex-col items-center justify-center p-6 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-slate-800/80 border border-slate-700 text-slate-400 flex items-center justify-center">
              <MapPin className="w-7 h-7 text-sky-400" />
            </div>
            <div className="space-y-1 max-w-md">
              <h3 className="text-base font-bold text-white">Nenhum ponto de telemetria encontrado</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Nenhum ponto de telemetria encontrado para os filtros selecionados. Ao iniciar o turno no PWA do condutor ou conectar o rastreador OBD2, os pontos serão persistidos no Supabase e traçados automaticamente aqui.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={() => aplicarFiltroRapido('mes')}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-xl shadow-lg transition-transform active:scale-95 cursor-pointer"
              >
                Ver Este Mês
              </button>
              <button
                onClick={async () => {
                  const carregadas = await carregarSessoes(veiculoId);
                  await carregarHistorico(veiculoId, sessaoSelecionadaId, carregadas);
                }}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl border border-slate-700 transition-colors cursor-pointer"
              >
                Atualizar Trajetos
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
              <span>Início: {(() => {
                const h0 = historico[0]?.data_hora_gps || historico[0]?.data_hora || (historico[0] as any)?.data_hora_servidor;
                if (!h0) return '—';
                const f = formatarDataHoraLocal(h0);
                return `${f.dataFormatada} ${f.horaFormatada}`;
              })()}</span>
              <span>Momento Atual: <strong className="text-sky-400">{(() => {
                const hp = pontoAtual?.data_hora_gps || pontoAtual?.data_hora || (pontoAtual as any)?.data_hora_servidor;
                if (!hp) return '—';
                const f = formatarDataHoraLocal(hp);
                return `${f.dataFormatada} ${f.horaFormatada}`;
              })()}</strong></span>
              <span>Término: {(() => {
                const hUlt = historico[historico.length - 1]?.data_hora_gps || historico[historico.length - 1]?.data_hora || (historico[historico.length - 1] as any)?.data_hora_servidor;
                if (!hUlt) return '—';
                const f = formatarDataHoraLocal(hUlt);
                return `${f.dataFormatada} ${f.horaFormatada}`;
              })()}</span>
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
              {(() => {
                const h = pontoAtual.data_hora_gps || pontoAtual.data_hora || (pontoAtual as any)?.data_hora_servidor;
                if (!h) return 'N/D';
                const f = formatarDataHoraLocal(h);
                return `${f.dataFormatada} ${f.horaFormatada}`;
              })()}
            </div>
          </div>
        </div>
      )}
      {/* Dossiê Operacional de Bordo & Auditoria (1 corrida por página + última página de Total Geral e Assinaturas) */}
      {dossieAberto && dossieDias.length > 0 && (
        <ModalDossiePDF
          dias={dossieDias}
          periodoLabel={obterIntervaloDatas().periodoLabel}
          motoristaFiltroLabel={
            motoristaFiltroId && motoristaFiltroId !== 'todos'
              ? (motoristasDoTenant.find(m => String(m.id) === String(motoristaFiltroId))?.nome || undefined)
              : undefined
          }
          onFechar={() => setDossieAberto(false)}
        />
      )}

      {/* Modal Exclusivo de Superadmin: Limpar / Zerar Histórico de Rotas no Supabase (Renderizado no nível raiz absoluto) */}
      {modalLimparAberto && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
          <div 
            className="relative w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden my-auto flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabeçalho */}
            <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-950/40">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-red-500/10 text-red-400 border border-red-500/20">
                  <Trash2 className="w-5 h-5"/>
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-white">Limpar Histórico de Trajetos & Sessões</h3>
                    <span className="px-2 py-0.5 text-[10px] font-bold bg-red-600 text-white rounded-full uppercase">SUPERADMIN</span>
                  </div>
                  <p className="text-xs text-slate-400">Expurgo de Telemetria (Supabase PostgreSQL)</p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setModalLimparAberto(false)} 
                disabled={limpandoHistorico}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5"/>
              </button>
            </div>

            {/* Corpo com scroll se necessário */}
            <div className="p-5 overflow-y-auto space-y-4 text-sm text-slate-300">
              {/* Card de Aviso */}
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs flex gap-3 items-start">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-400"/>
                <div>
                  <p className="font-semibold text-amber-200">Atenção SuperAdmin: Ação Irreversível</p>
                  <p className="mt-0.5 text-slate-300">Os registros de telemetria e corridas serão expurgados permanentemente das tabelas <code className="bg-slate-800 px-1 py-0.5 rounded text-amber-300">historico_posicoes</code> e <code className="bg-slate-800 px-1 py-0.5 rounded text-amber-300">sessoes_viatura</code> no Supabase PostgreSQL.</p>
                  <p className="mt-1 text-[11px] text-slate-400">Veículos, condutores, secretarias e permissões serão 100% preservados.</p>
                </div>
              </div>

              {/* Seleção do Escopo da Exclusão */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                  Selecione o Escopo da Exclusão:
                </label>
                <div className="space-y-2">
                  <label className="flex items-center gap-3 p-3 rounded-xl border border-slate-700 hover:bg-slate-800/60 cursor-pointer transition-colors">
                    <input 
                      type="radio" 
                      name="escopoExclusao" 
                      value="apenas_viatura" 
                      checked={escopoLimpeza === 'apenas_viatura'} 
                      onChange={() => setEscopoLimpeza('apenas_viatura')}
                      className="text-red-600 focus:ring-red-500" 
                    />
                    <div>
                      <span className="text-sm font-medium text-slate-200 block">Apenas os pontos desta viatura selecionada</span>
                      {veiculoAtual?.placa && (
                        <span className="text-xs text-slate-400 block mt-0.5">
                          {veiculoAtual.modelo || 'Veículo'} ({veiculoAtual.placa}) - {historico.length} pontos carregados
                        </span>
                      )}
                    </div>
                  </label>
                  <label className="flex items-center gap-3 p-3 rounded-xl border border-slate-700 hover:bg-slate-800/60 cursor-pointer transition-colors">
                    <input 
                      type="radio" 
                      name="escopoExclusao" 
                      value="todas_viaturas" 
                      checked={escopoLimpeza === 'todas_viaturas'} 
                      onChange={() => setEscopoLimpeza('todas_viaturas')}
                      className="text-red-600 focus:ring-red-500" 
                    />
                    <div>
                      <span className="text-sm font-medium text-slate-200 block">Todos os pontos de todas as viaturas desta organização</span>
                      {tenantAtual?.nome && (
                        <span className="text-xs text-slate-400 block mt-0.5">
                          Entidade: {tenantAtual.nome}
                        </span>
                      )}
                    </div>
                  </label>
                </div>
              </div>
            </div>

            {/* Rodapé com botões fixos e sempre acessíveis */}
            <div className="flex items-center justify-end gap-3 p-4 border-t border-slate-800 bg-slate-950/60">
              <button 
                type="button" 
                onClick={() => setModalLimparAberto(false)} 
                disabled={limpandoHistorico}
                className="px-4 py-2 text-sm font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button 
                type="button" 
                onClick={executarLimpeza} 
                disabled={limpandoHistorico} 
                className="px-4 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-500 active:bg-red-700 rounded-xl shadow-lg shadow-red-900/30 transition-all flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {limpandoHistorico ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Limpando...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-5 h-5" />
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

// Exportação direta, limpa e sem TDZ / Dead Zone
export default HistoricoRotas;
export { HistoricoRotas, HistoricoRotas as HistoricoTrajetosPage };
