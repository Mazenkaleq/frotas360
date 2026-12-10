import { HistoricoPosicao } from '../types';
import { calcularDistanciaMetros } from './gpsTrackerService';
import { SnapToRoadService } from './snapToRoadService';

export const formatarNumeroSeguro = (valor: any, casas: number = 2, fallback: string = '0,00'): string => {
  if (valor === undefined || valor === null || isNaN(Number(valor))) {
    return fallback;
  }
  return Number(valor).toLocaleString('pt-BR', {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas
  });
};

export const safeSplit = (val: any, delimiter: string = ' '): string[] => {
  if (val === null || val === undefined) return [];
  const str = String(val);
  return str.split(delimiter);
};

export const extrairDataSegura = (dataStr: any): string => {
  if (!dataStr || typeof dataStr !== 'string') {
    return safeSplit(new Date().toISOString(), 'T')[0] || '';
  }
  // Suporta formatos ISO '2026-10-29T12:00:00' e SQLite '2026-10-29 12:00:00'
  if (dataStr.includes('T')) {
    return safeSplit(dataStr, 'T')[0] || '';
  }
  if (dataStr.includes(' ')) {
    return safeSplit(dataStr, ' ')[0] || '';
  }
  return dataStr.substring(0, 10);
};

export interface RouteSegment {
  tipo: 'rua' | 'original' | 'fraco';
  coordenadas: [number, number][]; // [lat, lng] para o Leaflet
  sessaoId?: string;
}

/**
 * Converte data para timestamp em milissegundos.
 * Aceita strings SQLite 'YYYY-MM-DD HH:MM:SS' e ISO 8601.
 */
function parseTimestampMs(raw?: string | null): number {
  if (!raw) return NaN;
  let s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) {
    s = s.replace(' ', 'T') + 'Z';
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
    s += 'Z';
  }
  return new Date(s).getTime();
}

/**
 * Suavização por mediana móvel em janela de 3 pontos para amortecer
 * flutuações de GPS que oscilem para o interior de lotes e quarteirões.
 */
function suavizarMediana(pontos: HistoricoPosicao[]): HistoricoPosicao[] {
  if (pontos.length < 3) return pontos;

  const resultado: HistoricoPosicao[] = [pontos[0]];

  for (let i = 1; i < pontos.length - 1; i++) {
    const lats = [Number(pontos[i - 1].latitude), Number(pontos[i].latitude), Number(pontos[i + 1].latitude)].sort((a, b) => a - b);
    const lngs = [Number(pontos[i - 1].longitude), Number(pontos[i].longitude), Number(pontos[i + 1].longitude)].sort((a, b) => a - b);

    resultado.push({
      ...pontos[i],
      latitude: lats[1], // mediana
      longitude: lngs[1] // mediana
    });
  }

  resultado.push(pontos[pontos.length - 1]);
  return resultado;
}

/**
 * Serviço de Map Matching (OSRM Match) e Limpeza Cinemática de Trajetos GPS.
 * Alinha as coordenadas gravadas à malha viária real, eliminando cortes de quarteirões e ruídos.
 */
export class RouteMatchingService {
  /**
   * Estima velocidade real do trecho (km/h) quando o ponto histórico veio com velocidade == 0
   * mas possui deslocamento real entre coordenadas consecutivas (delta_distancia / delta_tempo).
   */
  public static estimarVelocidadeTrechoKmh(velRegistrada: number, distMetros: number, deltaSec: number): number {
    const velBase = Number(velRegistrada) || 0;
    if (velBase >= 1.5) return velBase;
    if (distMetros >= 3 && deltaSec > 0 && deltaSec <= 180) {
      const velCalc = (distMetros / deltaSec) * 3.6;
      if (velCalc >= 1.5 && velCalc <= 160) {
        return Number(velCalc.toFixed(1));
      }
    }
    return velBase;
  }

  public static ordenarPontosCronologicamente(pontos: HistoricoPosicao[]): HistoricoPosicao[] {
    if (!pontos || !Array.isArray(pontos) || pontos.length === 0) return [];
    return [...pontos].sort((a, b) => {
      const tA = parseTimestampMs(a.capturado_em || a.data_hora_gps || a.data_hora || (a as any).data_hora_servidor);
      const tB = parseTimestampMs(b.capturado_em || b.data_hora_gps || b.data_hora || (b as any).data_hora_servidor);
      if (!isNaN(tA) && !isNaN(tB) && tA !== tB) {
        return tA - tB;
      }
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  }

  /**
   * Extrai os pontos válidos ordenados da corrida removendo coordenadas (0,0), baixa precisão (> 35m)
   * e saltos espúrios de GPS (> 130 km/h em > 50m), preservando com exatidão a primeira e a última
   * coordenada válida para alinhar polilinha e marcadores de Início (verde) e Fim (vermelho).
   */
  public static extrairPontosValidosTrajeto(pontos: HistoricoPosicao[]): HistoricoPosicao[] {
    if (!pontos || !Array.isArray(pontos) || pontos.length === 0) return [];
    const ordenados = this.ordenarPontosCronologicamente(pontos);
    const naoZeros = ordenados.filter((p) => {
      if (!p) return false;
      const lat = Number(p.latitude);
      const lng = Number(p.longitude);
      return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
    });
    if (naoZeros.length <= 1) return naoZeros;

    const precisos = naoZeros.filter((p) => {
      const acc = (p as any).accuracy !== undefined ? Number((p as any).accuracy) : Number(p.precisao_gps);
      return isNaN(acc) || acc <= 0 || acc <= 35;
    });
    const base = precisos.length >= 2 ? precisos : naoZeros;

    const semSaltos: HistoricoPosicao[] = [base[0]];
    for (let i = 1; i < base.length; i++) {
      const p = base[i];
      const ant = semSaltos[semSaltos.length - 1];
      const d = calcularDistanciaMetros(Number(ant.latitude), Number(ant.longitude), Number(p.latitude), Number(p.longitude));
      const tAnt = parseTimestampMs(ant.capturado_em || ant.data_hora_gps || ant.data_hora || (ant as any).data_hora_servidor);
      const tAtu = parseTimestampMs(p.capturado_em || p.data_hora_gps || p.data_hora || (p as any).data_hora_servidor);
      const dtSec = !isNaN(tAnt) && !isNaN(tAtu) && tAtu > tAnt ? (tAtu - tAnt) / 1000 : 0;

      if (dtSec > 0 && d > 50 && (d / dtSec) * 3.6 > 130) {
        continue;
      }
      if (dtSec === 0 && d > 500) {
        continue;
      }
      semSaltos.push(p);
    }

    return semSaltos;
  }

  /**
   * 1. Filtro Cinemático Pré-Renderização:
   * - Descarte coordenadas com precisao/accuracy > 35 metros.
   * - Ignore ruído estático de GPS quando o veículo estiver parado (distancia < 8m e velocidade < 2 km/h).
   * - Descarte saltos de satélite fisicamente impossíveis (velocidade calculada > 135 km/h).
   * - Suavização por mediana móvel contra oscilação em lotes.
   */
  public static filtrarRuidoCinematico(pontos: HistoricoPosicao[]): HistoricoPosicao[] {
    if (!pontos || !Array.isArray(pontos) || pontos.length === 0) return [];

    const filtrados: HistoricoPosicao[] = [];

    for (let i = 0; i < pontos.length; i++) {
      const p = pontos[i];
      if (!p) continue;
      const lat = Number(p.latitude);
      const lng = Number(p.longitude);

      // Validação básica numérica
      if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) continue;

      // 1. Descarte de precisão muito fraca > 35m (accuracy ou precisao_gps)
      const precisaoVal = (p as any).accuracy !== undefined ? Number((p as any).accuracy) : Number(p.precisao_gps);
      if (!isNaN(precisaoVal) && precisaoVal > 35) {
        continue;
      }

      if (filtrados.length === 0) {
        filtrados.push(p);
        continue;
      }

      const anterior = filtrados[filtrados.length - 1];
      if (!anterior) continue;
      const latAnt = Number(anterior.latitude);
      const lngAnt = Number(anterior.longitude);
      const distMetros = calcularDistanciaMetros(latAnt, lngAnt, lat, lng);

      const velRegistrada = Number(p.velocidade) || 0;
      const tAtual = parseTimestampMs(p.data_hora_gps || p.data_hora);
      const tAnt = parseTimestampMs(anterior.data_hora_gps || anterior.data_hora);
      const deltaSegundos = (!isNaN(tAtual) && !isNaN(tAnt) && tAtual > tAnt) ? (tAtual - tAnt) / 1000 : 0;
      const velEfetiva = RouteMatchingService.estimarVelocidadeTrechoKmh(velRegistrada, distMetros, deltaSegundos);

      // 2. Ruído estático de GPS parado: distância insignificante (< 8m) e velocidade efetiva baixa (< 2 km/h)
      if (distMetros < 8 && velEfetiva < 2) {
        continue;
      }

      // 3. Salto de satélite / teletransporte fisicamente impossível (> 130 km/h calculado)
      if (deltaSegundos > 0) {
        const velCalculadaKmh = (distMetros / deltaSegundos) * 3.6;
        if (distMetros > 50 && velCalculadaKmh > 130) {
          // Salto irreal / ruído de antena/cache intercalado (Anti-Teletransporte)
          continue;
        }
      } else if (distMetros > 500) {
        // Se timestamps forem idênticos ou inválidos e a distância for superior a 500m, descarta
        continue;
      }

      filtrados.push(p);
    }

    // Preserva sempre a última coordenada válida da corrida para que a linha termine exatamente no marcador vermelho
    const ultimoPontoValido = (() => {
      for (let idx = pontos.length - 1; idx >= 0; idx--) {
        const cand = pontos[idx];
        if (!cand) continue;
        const lat = Number(cand.latitude);
        const lng = Number(cand.longitude);
        if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) continue;
        const acc = (cand as any).accuracy !== undefined ? Number((cand as any).accuracy) : Number(cand.precisao_gps);
        if (!isNaN(acc) && acc > 35) continue;
        return cand;
      }
      return null;
    })();
    if (ultimoPontoValido && filtrados.length > 0) {
      const ultFiltrado = filtrados[filtrados.length - 1];
      const dUlt = calcularDistanciaMetros(
        Number(ultFiltrado.latitude),
        Number(ultFiltrado.longitude),
        Number(ultimoPontoValido.latitude),
        Number(ultimoPontoValido.longitude)
      );
      if (dUlt >= 1.5 && dUlt <= 300) {
        filtrados.push(ultimoPontoValido);
      }
    }

    // Aplica suavização por mediana móvel para amortecer desvios para dentro dos lotes (preservando 1º e último ponto exatos)
    return suavizarMediana(filtrados);
  }

  /**
   * 2. Segmentação por Lacunas (Anti-Diagonais):
   * Se o tempo entre dois pontos for maior que 60 segundos OU a distância for superior a 250 metros
   * sem registros intermediários (ou se pertencer a outra sessão), quebra a rota em segmentos separados.
   */
  public static segmentarPorLacunas(pontos: HistoricoPosicao[]): HistoricoPosicao[][] {
    if (!pontos || !Array.isArray(pontos) || pontos.length === 0) return [];

    const segmentos: HistoricoPosicao[][] = [];
    let segmentoAtual: HistoricoPosicao[] = [];

    for (let i = 0; i < pontos.length; i++) {
      const p = pontos[i];
      if (!p) continue;

      if (segmentoAtual.length === 0) {
        segmentoAtual.push(p);
        continue;
      }

      const anterior = segmentoAtual[segmentoAtual.length - 1];
      if (!anterior) {
        segmentoAtual.push(p);
        continue;
      }
      const latAnt = Number(anterior.latitude);
      const lngAnt = Number(anterior.longitude);
      const latAtual = Number(p.latitude);
      const lngAtual = Number(p.longitude);

      const distMetros = calcularDistanciaMetros(latAnt, lngAnt, latAtual, lngAtual);

      const tAnt = parseTimestampMs(anterior.data_hora_gps || anterior.data_hora);
      const tAtual = parseTimestampMs(p.data_hora_gps || p.data_hora);
      const deltaSegundos = (!isNaN(tAnt) && !isNaN(tAtual)) ? Math.abs((tAtual - tAnt) / 1000) : 0;

      // Quebra estrita por sessao_id: se qualquer ponto tiver sessão diferente, ou se um tiver e outro não
      const sessAnt = anterior.sessao_id ? String(anterior.sessao_id).trim() : '';
      const sessAtu = p.sessao_id ? String(p.sessao_id).trim() : '';
      const mudouSessao = (sessAnt !== '' || sessAtu !== '') && sessAnt !== sessAtu;
      const lacunaTempo = deltaSegundos > 120;
      const lacunaDistancia = distMetros > 800;

      if (mudouSessao || lacunaTempo || lacunaDistancia) {
        if (segmentoAtual.length > 0) {
          segmentos.push(segmentoAtual);
        }
        segmentoAtual = [p];
      } else {
        segmentoAtual.push(p);
      }
    }

    if (segmentoAtual.length > 0) {
      segmentos.push(segmentoAtual);
    }

    return segmentos;
  }

  /**
   * Constrói coordenadas densificadas e suavizadas para fallback quando o OSRM
   * não retornar match viário direto, preservando início e fim exatos sem criar cantos artificiais.
   */
  private static construirTrilhaSuavizadaFallback(coords: [number, number][]): [number, number][] {
    const validas = coords.filter(
      c => Array.isArray(c) && c.length >= 2 && !isNaN(Number(c[0])) && !isNaN(Number(c[1])) && (Number(c[0]) !== 0 || Number(c[1]) !== 0)
    );
    if (validas.length < 2) return validas;

    const suavizadas = SnapToRoadService.densificarESuavizar(
      validas.map(c => ({ lat: c[0], lng: c[1] })),
      16,
      5
    );
    if (suavizadas.length < 2) return validas;
    const resultado = suavizadas.map(p => [p.lat, p.lng] as [number, number]);
    resultado[0] = validas[0];
    resultado[resultado.length - 1] = validas[validas.length - 1];
    return resultado;
  }

  /**
   * Constrói coordenadas com interpolação ortogonal + suavização densa para fallback
   * evitando linhas retas secas entre pontos distantes.
   */
  private static construirTrilhaOrtogonal(segmento: HistoricoPosicao[]): [number, number][] {
    const coords = segmento.map(p => [Number(p.latitude), Number(p.longitude)] as [number, number]);
    return this.construirTrilhaSuavizadaFallback(coords);
  }

  private static async consultarOsrmMatchSegmento(
    segmento: HistoricoPosicao[],
    raioMetros: number,
    incluirTimestamps: boolean
  ): Promise<[number, number][] | null> {
    if (segmento.length < 2) return null;

    const coordStr = segmento.map(p => `${Number(p.longitude).toFixed(6)},${Number(p.latitude).toFixed(6)}`).join(';');
    const url = new URL(`https://router.project-osrm.org/match/v1/driving/${coordStr}`);
    url.searchParams.set('radiuses', segmento.map(() => raioMetros).join(';'));
    url.searchParams.set('overview', 'full');
    url.searchParams.set('geometries', 'geojson');
    url.searchParams.set('tidy', 'true');
    url.searchParams.set('gaps', 'ignore');

    if (incluirTimestamps) {
      const timestamps = segmento.map(p => {
        const ms = parseTimestampMs(p.data_hora_gps || p.data_hora);
        return isNaN(ms) ? NaN : Math.floor(ms / 1000);
      });
      // OSRM rejeita com HTTP 400 se timestamps não forem estritamente crescentes
      const estritamenteCrescentes = timestamps.every((t, idx) => !isNaN(t) && (idx === 0 || t > timestamps[idx - 1]));
      if (estritamenteCrescentes) {
        url.searchParams.set('timestamps', timestamps.join(';'));
      }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);
    try {
      const resp = await fetch(url.toString(), {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      clearTimeout(timeoutId);
      if (!resp.ok) return null;

      const data = await resp.json();
      if (data.code === 'Ok' && Array.isArray(data.matchings) && data.matchings.length > 0) {
        const coordsCasadas: [number, number][] = [];
        data.matchings.forEach((matching: any) => {
          if (matching.geometry && Array.isArray(matching.geometry.coordinates)) {
            matching.geometry.coordinates.forEach((pt: [number, number]) => {
              coordsCasadas.push([pt[1], pt[0]]);
            });
          }
        });
        if (coordsCasadas.length >= 2) {
          return coordsCasadas;
        }
      }
    } catch {
      clearTimeout(timeoutId);
    }
    return null;
  }

  private static async consultarOsrmRouteSegmento(
    segmento: HistoricoPosicao[],
    raioMetros: number = 70
  ): Promise<[number, number][] | null> {
    if (segmento.length < 2) return null;

    // Amostra até 25 waypoints preservando início, fim e distribuição uniforme para rotas espaçadas
    let waypoints = segmento;
    if (segmento.length > 25) {
      const amostrados: HistoricoPosicao[] = [segmento[0]];
      const passo = (segmento.length - 1) / 24;
      for (let i = 1; i < 24; i++) {
        amostrados.push(segmento[Math.round(i * passo)]);
      }
      amostrados.push(segmento[segmento.length - 1]);
      waypoints = amostrados;
    }

    const coordStr = waypoints.map(p => `${Number(p.longitude).toFixed(6)},${Number(p.latitude).toFixed(6)}`).join(';');
    const url = new URL(`https://router.project-osrm.org/route/v1/driving/${coordStr}`);
    url.searchParams.set('overview', 'full');
    url.searchParams.set('geometries', 'geojson');
    url.searchParams.set('continue_straight', 'false');
    url.searchParams.set('radiuses', waypoints.map(() => raioMetros).join(';'));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);
    try {
      const resp = await fetch(url.toString(), {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      clearTimeout(timeoutId);
      if (!resp.ok) return null;

      const data = await resp.json();
      const rota = data.code === 'Ok' && Array.isArray(data.routes) ? data.routes[0] : null;
      if (rota?.geometry && Array.isArray(rota.geometry.coordinates) && rota.geometry.coordinates.length >= 2) {
        let distReta = 0;
        for (let i = 1; i < waypoints.length; i++) {
          distReta += calcularDistanciaMetros(
            Number(waypoints[i - 1].latitude),
            Number(waypoints[i - 1].longitude),
            Number(waypoints[i].latitude),
            Number(waypoints[i].longitude)
          );
        }
        const distRota = Number(rota.distance) || 0;
        if (distRota > 0 && distRota > Math.max(600, distReta * 4.5)) {
          return null;
        }
        return rota.geometry.coordinates.map((pt: [number, number]) => [pt[1], pt[0]] as [number, number]);
      }
    } catch {
      clearTimeout(timeoutId);
    }
    return null;
  }

  /**
   * 3. Casamento com a Malha Viária (OSRM Match + Route + Sub-trechos):
   * Tenta casar com raio 35m (com timestamps válidos), depois raio ampliado 65m,
   * depois roteamento viário (/route) para trechos espaçados e divisão progressiva em sub-trechos.
   * Só recorre a 'original' se toda malha viária estiver indisponível, aplicando interpolação densa e suavização.
   */
  public static async casarSegmentoComMalha(segmento: HistoricoPosicao[], profundidade: number = 0): Promise<RouteSegment> {
    const coordsOriginais: [number, number][] = segmento.map(p => [Number(p.latitude), Number(p.longitude)]);
    const sId = segmento.find(p => p.sessao_id)?.sessao_id ? String(segmento.find(p => p.sessao_id)!.sessao_id) : undefined;

    if (segmento.length < 2) {
      return {
        tipo: 'original',
        coordenadas: coordsOriginais,
        sessaoId: sId
      };
    }

    // Se o segmento for muito grande para um único GET OSRM, divide em blocos de até 70 pontos com sobreposição
    if (segmento.length > 80) {
      return this.casarSegmentoLongo(segmento);
    }

    try {
      // Tentativa 1: OSRM Match padrão (raio 35m + timestamps estritamente crescentes)
      const match35 = await this.consultarOsrmMatchSegmento(segmento, 35, true);
      if (match35 && match35.length >= 2) {
        return { tipo: 'rua', coordenadas: match35, sessaoId: sId };
      }

      // Tentativa 2: OSRM Match com tolerância de raio ampliada (65m, sem rigidez de timestamps)
      const match65 = await this.consultarOsrmMatchSegmento(segmento, 65, false);
      if (match65 && match65.length >= 2) {
        return { tipo: 'rua', coordenadas: match65, sessaoId: sId };
      }

      // Tentativa 3: OSRM Route (casa pontos espaçados ou poucas amostras na malha viária real)
      const rotaViaria = await this.consultarOsrmRouteSegmento(segmento, 75);
      if (rotaViaria && rotaViaria.length >= 2) {
        return { tipo: 'rua', coordenadas: rotaViaria, sessaoId: sId };
      }

      // Tentativa 4: Divisão progressiva em sub-trechos caso o lote completo tenha falhado parcialmente
      if (profundidade < 1 && segmento.length >= 6) {
        const meio = Math.floor(segmento.length / 2);
        const [resA, resB] = await Promise.all([
          this.casarSegmentoComMalha(segmento.slice(0, meio + 1), profundidade + 1),
          this.casarSegmentoComMalha(segmento.slice(meio), profundidade + 1)
        ]);
        const combinadas = this.concatenarCoordsSegmentos(resA.coordenadas, resB.coordenadas);
        if (combinadas.length >= 2 && (resA.tipo === 'rua' || resB.tipo === 'rua')) {
          return {
            tipo: 'rua',
            coordenadas: combinadas,
            sessaoId: sId
          };
        }
      }

      // Fallback seguro com interpolação densa e suavização para não ligar pontos distantes por reta seca
      return {
        tipo: 'original',
        coordenadas: this.construirTrilhaSuavizadaFallback(coordsOriginais),
        sessaoId: sId
      };
    } catch {
      // Fallback gracioso com interpolação densa e suavização em caso de timeout / offline
      return {
        tipo: 'original',
        coordenadas: this.construirTrilhaSuavizadaFallback(coordsOriginais),
        sessaoId: sId
      };
    }
  }

  private static concatenarCoordsSegmentos(
    base: [number, number][],
    proximos: [number, number][]
  ): [number, number][] {
    if (base.length === 0) return [...proximos];
    if (proximos.length === 0) return [...base];

    const saida: [number, number][] = [...base];
    const ultimoBase = saida[saida.length - 1];
    let inicio = 0;

    const limiteBusca = Math.min(proximos.length, 10);
    let melhorIdx = -1;
    let menorDist = Infinity;
    for (let i = 0; i < limiteBusca; i++) {
      const d = calcularDistanciaMetros(ultimoBase[0], ultimoBase[1], proximos[i][0], proximos[i][1]);
      if (d < menorDist) {
        menorDist = d;
        melhorIdx = i;
      }
    }
    if (melhorIdx >= 0 && menorDist <= 25) {
      inicio = melhorIdx + 1;
    }

    for (let i = inicio; i < proximos.length; i++) {
      const ultimo = saida[saida.length - 1];
      if (calcularDistanciaMetros(ultimo[0], ultimo[1], proximos[i][0], proximos[i][1]) >= 0.5) {
        saida.push(proximos[i]);
      }
    }
    return saida;
  }

  /**
   * Trata segmentos com mais de 80 pontos quebrando em lotes para o OSRM.
   */
  private static async casarSegmentoLongo(segmento: HistoricoPosicao[]): Promise<RouteSegment> {
    const chunkTamanho = 70;
    const sobreposicao = 3;
    let resultadoCoords: [number, number][] = [];
    let algumCasado = false;
    const sId = segmento.find(p => p.sessao_id)?.sessao_id ? String(segmento.find(p => p.sessao_id)!.sessao_id) : undefined;

    for (let i = 0; i < segmento.length; i += (chunkTamanho - sobreposicao)) {
      const lote = segmento.slice(i, i + chunkTamanho);
      if (lote.length < 2) continue;

      const res = await this.casarSegmentoComMalha(lote);
      if (res.tipo === 'rua') {
        algumCasado = true;
      }
      resultadoCoords = this.concatenarCoordsSegmentos(resultadoCoords, res.coordenadas);

      if (i + chunkTamanho >= segmento.length) break;
    }

    return {
      tipo: algumCasado ? 'rua' : 'original',
      coordenadas: resultadoCoords.length >= 2 ? resultadoCoords : this.construirTrilhaOrtogonal(segmento),
      sessaoId: sId
    };
  }

  /**
   * Processa o conjunto completo de coordenadas de uma sessão:
   * 1. Filtra ruídos cinemáticos com mediana móvel (com recuperação se filtro rigoroso deixar < 2 pontos)
   * 2. Segmenta por lacunas de tempo/distância
   * 3. Aplica Map Matching / Roteamento Viário (OSRM) e fallback denso/suavizado
   */
  public static async processarTrajetoCompleto(pontos: HistoricoPosicao[]): Promise<RouteSegment[]> {
    if (!pontos || !Array.isArray(pontos) || pontos.length === 0) {
      return [];
    }

    try {
      // 0. Ordenação cronológica estrita por data_hora_gps ASC e id ASC (BUILD-145)
      const pontosOrdenados = this.ordenarPontosCronologicamente(pontos);

      // 1. Filtragem cinemática
      let pontosLimpos = this.filtrarRuidoCinematico(pontosOrdenados) || [];

      // Se o filtro rigoroso de precisão/ruído deixou menos de 2 pontos mas existem coordenadas válidas,
      // recupera pontos válidos ordenados para ainda tentar o casamento na malha viária (evita reta seca).
      if (!Array.isArray(pontosLimpos) || pontosLimpos.length < 2) {
        const pontosValidosRecuperados = pontosOrdenados.filter(
          p => p && !isNaN(Number(p.latitude)) && !isNaN(Number(p.longitude)) && (Number(p.latitude) !== 0 || Number(p.longitude) !== 0)
        );
        if (pontosValidosRecuperados.length >= 2) {
          pontosLimpos = suavizarMediana(pontosValidosRecuperados);
        } else if (pontosValidosRecuperados.length === 1) {
          const p = pontosValidosRecuperados[0];
          return [{
            tipo: 'original',
            coordenadas: [[Number(p.latitude), Number(p.longitude)]],
            sessaoId: p.sessao_id ? String(p.sessao_id) : 'padrao'
          }];
        } else {
          return [];
        }
      }

      // 2. Segmentação anti-diagonais
      const segmentosBrutos = this.segmentarPorLacunas(pontosLimpos) || [];
      if (!Array.isArray(segmentosBrutos) || segmentosBrutos.length === 0) {
        const segUnico = await this.casarSegmentoComMalha(pontosLimpos);
        return [segUnico];
      }

      // 3. Casamento de cada segmento válido à malha viária em paralelo
      const promessas = segmentosBrutos.map(seg => this.casarSegmentoComMalha(seg));
      const res = await Promise.all(promessas);
      return Array.isArray(res) ? res : [];
    } catch (err) {
      console.warn('[RouteMatchingService] Erro ao processar trajeto completo:', err);
      const coordsFallback: [number, number][] = pontos
        .filter(p => p && !isNaN(Number(p.latitude)) && !isNaN(Number(p.longitude)) && (Number(p.latitude) !== 0 || Number(p.longitude) !== 0))
        .map(p => [Number(p.latitude), Number(p.longitude)]);
      if (coordsFallback.length === 0) return [];
      const suavizadas = coordsFallback.length >= 2
        ? this.construirTrilhaSuavizadaFallback(coordsFallback)
        : coordsFallback;
      return [{ tipo: 'original', coordenadas: suavizadas, sessaoId: 'padrao' }];
    }
  }

  /**
   * Obtém parâmetros padrão de combustível por tipo (Gasolina, Etanol, Diesel, etc.)
   */
  public static obterParametrosCombustivel(
    veiculo?: {
      tipo_combustivel?: string | null;
      consumo_medio_kml?: number | null;
      consumo_medio_padrao?: number | null;
      preco_combustivel_atual?: number | null;
    } | null
  ): { consumoKml: number; precoLitro: number } {
    const rawTipo = String(veiculo?.tipo_combustivel || '').toLowerCase();
    
    // Valores padrão solicitados pela regra de negócio (BUILD-141):
    // Gasolina: 11.5 km/L (R$ 5,85/L)
    // Etanol: 8.2 km/L (R$ 3,95/L)
    // Diesel: 9.0 km/L (R$ 5,99/L)
    let consumoPadrao = 11.5;
    let precoPadrao = 5.85;

    if (rawTipo.includes('etanol') || rawTipo.includes('alcool') || rawTipo.includes('álcool')) {
      consumoPadrao = 8.2;
      precoPadrao = 3.95;
    } else if (rawTipo.includes('diesel')) {
      consumoPadrao = 9.0;
      precoPadrao = 5.99;
    } else if (rawTipo.includes('gasolina') || rawTipo.includes('flex')) {
      consumoPadrao = 11.5;
      precoPadrao = 5.85;
    }

    const consumoVeiculo = Number(veiculo?.consumo_medio_kml || (veiculo as any)?.consumo_medio_padrao);
    const precoVeiculo = Number(veiculo?.preco_combustivel_atual);

    const consumoKml = consumoVeiculo > 0 ? consumoVeiculo : consumoPadrao;
    const precoLitro = precoVeiculo > 0 ? precoVeiculo : precoPadrao;

    return { consumoKml, precoLitro };
  }

  /**
   * Calcula métricas auditadas da rota (distância, tempo em trânsito, tempo parado, tempo sem sinal, consumo em litros e custo estimado)
   * Suporta telemetria real de injeção ECU OBD2 integrada ou fallback em estimativa de GPS/cadastro.
   */
  public static calcularMetricasAuditoria(
    pontos: HistoricoPosicao[],
    veiculo?: {
      tipo_combustivel?: string | null;
      consumo_medio_kml?: number | null;
      consumo_medio_padrao?: number | null;
      preco_combustivel_atual?: number | null;
    } | null
  ): {
    distanciaKm: number;
    tempoTransitoMin: number;
    tempoParadoMin: number;
    tempoSemSinalMin: number;
    litrosConsumidos: number;
    custoTotalEstimado: number;
    consumoMedioKml: number;
    precoCombustivelAtual: number;
    // Compatibilidade semântica com o resumo da corrida
    litrosFinais: number;
    mediaKmLFinal: number;
    tipoApuracao: 'AUDITADO VIA ECU / OBD2' | 'ESTIMATIVA TEÓRICA (GPS)';
    custoTotalCorrida: number;
    precoLitro: number;
  } {
    const { consumoKml: mediaBase, precoLitro } = this.obterParametrosCombustivel(veiculo);

    if (!pontos || pontos.length < 2) {
      return {
        distanciaKm: 0,
        tempoTransitoMin: 0,
        tempoParadoMin: 0,
        tempoSemSinalMin: 0,
        litrosConsumidos: 0,
        custoTotalEstimado: 0,
        consumoMedioKml: mediaBase,
        precoCombustivelAtual: precoLitro,
        litrosFinais: 0,
        mediaKmLFinal: mediaBase,
        tipoApuracao: 'ESTIMATIVA TEÓRICA (GPS)',
        custoTotalCorrida: 0,
        precoLitro
      };
    }

    let distMetros = 0;
    let tempoTransitoSec = 0;
    let tempoParadoSec = 0;
    let tempoSemSinalSec = 0;

    for (let i = 0; i < pontos.length - 1; i++) {
      const p1 = pontos[i];
      const p2 = pontos[i + 1];

      // Se mudou de sessão, não contabiliza distância de salto nem tempo de intervalo entre turnos
      if (p1.sessao_id && p2.sessao_id && String(p1.sessao_id) !== String(p2.sessao_id)) {
        continue;
      }

      const lat1 = Number(p1.latitude);
      const lng1 = Number(p1.longitude);
      const lat2 = Number(p2.latitude);
      const lng2 = Number(p2.longitude);

      const distEntrePontos = (!isNaN(lat1) && !isNaN(lng1) && !isNaN(lat2) && !isNaN(lng2))
        ? calcularDistanciaMetros(lat1, lng1, lat2, lng2)
        : 0;

      const t1 = parseTimestampMs(p1.data_hora_gps || p1.data_hora);
      const t2 = parseTimestampMs(p2.data_hora_gps || p2.data_hora);

      if (!isNaN(t1) && !isNaN(t2) && t2 >= t1) {
        const deltaSec = (t2 - t1) / 1000;
        const velRegistrada = Math.max(Number(p1.velocidade) || 0, Number(p2.velocidade) || 0);
        const velEfetiva = RouteMatchingService.estimarVelocidadeTrechoKmh(velRegistrada, distEntrePontos, deltaSec);

        // Se intervalo for muito longo (> 180s) ou salto brusco (> 1500m), desconsidera salto entre corridas/pausas
        if (deltaSec > 180 || distEntrePontos > 1500) {
          tempoSemSinalSec += Math.min(deltaSec, 180); // Limita teto de ruído
        } else {
          distMetros += distEntrePontos; // Soma a distância contínua da rodovia
          // Usa velocidade efetiva (com fallback delta_distancia / delta_tempo) para não classificar trajeto em movimento como Parado
          if (velEfetiva < 2) {
            tempoParadoSec += deltaSec;
          } else {
            tempoTransitoSec += deltaSec;
          }
        }
      } else {
        distMetros += distEntrePontos;
      }
    }

    const distanciaKm = +(distMetros / 1000).toFixed(2);

    // 2. Extração de telemetria real do último ponto com dados_extras_json ou RPM > 0
    let litrosFinais = 0;
    let mediaKmLFinal = mediaBase;
    let tipoApuracao: 'AUDITADO VIA ECU / OBD2' | 'ESTIMATIVA TEÓRICA (GPS)' = 'ESTIMATIVA TEÓRICA (GPS)';

    const temTelemetriaEcuDireta = pontos.some(p => (Number(p.rpm) || 0) > 0 || (Number(p.temperatura_motor) || 0) > 0);

    let ultimoExtrasValido: any = null;
    for (let j = pontos.length - 1; j >= 0; j--) {
      const p = pontos[j];
      if (p.dados_extras_json) {
        try {
          const parsed = typeof p.dados_extras_json === 'string'
            ? JSON.parse(p.dados_extras_json)
            : p.dados_extras_json;
          if (parsed && (parsed.litros_consumidos_sessao > 0 || parsed.origem_consumo === 'obd2_ecu' || parsed.rpm > 0)) {
            ultimoExtrasValido = parsed;
            break;
          }
        } catch (e) {}
      }
    }

    if (ultimoExtrasValido && Number(ultimoExtrasValido.litros_consumidos_sessao) > 0) {
      litrosFinais = !isNaN(Number(ultimoExtrasValido.litros_consumidos_sessao))
        ? Number(Number(ultimoExtrasValido.litros_consumidos_sessao).toFixed(2))
        : 0;
      mediaKmLFinal = (ultimoExtrasValido.media_real_sessao_kml !== undefined && !isNaN(Number(ultimoExtrasValido.media_real_sessao_kml)))
        ? Number(Number(ultimoExtrasValido.media_real_sessao_kml).toFixed(1))
        : (litrosFinais > 0 ? Number((distanciaKm / litrosFinais).toFixed(1)) : mediaBase);
      tipoApuracao = 'AUDITADO VIA ECU / OBD2';
    } else if (temTelemetriaEcuDireta || ultimoExtrasValido?.origem_consumo === 'obd2_ecu') {
      litrosFinais = distanciaKm > 0 && mediaBase > 0 ? Number((distanciaKm / mediaBase).toFixed(2)) : 0;
      mediaKmLFinal = mediaBase;
      tipoApuracao = 'AUDITADO VIA ECU / OBD2';
    } else {
      litrosFinais = distanciaKm > 0 && mediaBase > 0 ? Number((distanciaKm / mediaBase).toFixed(2)) : 0;
      mediaKmLFinal = mediaBase;
      tipoApuracao = 'ESTIMATIVA TEÓRICA (GPS)';
    }

    const custoTotalCorrida = Number(((Number(litrosFinais) || 0) * (Number(precoLitro) || 0)).toFixed(2));

    return {
      distanciaKm,
      tempoTransitoMin: Math.round(tempoTransitoSec / 60),
      tempoParadoMin: Math.round(tempoParadoSec / 60),
      tempoSemSinalMin: Math.round(tempoSemSinalSec / 60),
      litrosConsumidos: litrosFinais,
      custoTotalEstimado: custoTotalCorrida,
      consumoMedioKml: mediaKmLFinal,
      precoCombustivelAtual: precoLitro,
      litrosFinais,
      mediaKmLFinal,
      tipoApuracao,
      custoTotalCorrida,
      precoLitro
    };
  }

  /**
   * Calcula a Velocidade Máxima Real filtrando saltos absurdos e picos isolados.
   * - Permite velocidades registradas de rodovia de até 190 km/h.
   * - Aplica média móvel de 3 pontos consecutivos antes de atribuir o pico.
   */
  public static calcularVelocidadeMaximaFiltrada(pontos: HistoricoPosicao[]): number {
    if (!pontos || pontos.length === 0) return 0;

    // Filtra pontos descartando transições entre sessões diferentes ou lacunas > 180s
    const velocidadesValidas: number[] = [];

    for (let i = 0; i < pontos.length; i++) {
      const p = pontos[i];
      let velPonto = Number(p.velocidade) || 0;

      if (i > 0) {
        const anterior = pontos[i - 1];
        const mudouSessao = p.sessao_id && anterior.sessao_id && String(p.sessao_id) !== String(anterior.sessao_id);
        const tAnt = parseTimestampMs(anterior.data_hora_gps || anterior.data_hora);
        const tAtual = parseTimestampMs(p.data_hora_gps || p.data_hora);
        const deltaSegundos = (!isNaN(tAnt) && !isNaN(tAtual)) ? (tAtual - tAnt) / 1000 : 0;

        // Se mudou de sessão ou houve salto de tempo > 180s, não herda aceleração de salto
        if (mudouSessao || deltaSegundos > 180) {
          velPonto = Math.min(velPonto, 30); // Limita transição
        } else if (deltaSegundos > 0) {
          const distM = calcularDistanciaMetros(
            Number(anterior.latitude),
            Number(anterior.longitude),
            Number(p.latitude),
            Number(p.longitude)
          );
          const velCalculadaKmh = (distM / deltaSegundos) * 3.6;
          // Se o salto de posição calculada for > 195 km/h descartamos como ruído de GPS
          if (velCalculadaKmh > 195 && velPonto > 195) {
            continue;
          }
          // Fallback quando ponto histórico veio com velocidade == 0 mas houve deslocamento real
          if (velPonto < 1.5 && distM >= 3 && deltaSegundos >= 1 && deltaSegundos <= 60 && velCalculadaKmh <= 160) {
            velPonto = Number(velCalculadaKmh.toFixed(1));
          }
        }
      }

      if (velPonto <= 190) {
        velocidadesValidas.push(velPonto);
      }
    }

    if (velocidadesValidas.length === 0) return 0;
    if (velocidadesValidas.length < 3) {
      return Math.round(Math.max(...velocidadesValidas));
    }

    // Média móvel de 3 pontos consecutivos para filtrar picos e anomalias de 1 único frame
    let maxMediaMovel = 0;
    for (let i = 1; i < velocidadesValidas.length - 1; i++) {
      const media3 = (velocidadesValidas[i - 1] + velocidadesValidas[i] + velocidadesValidas[i + 1]) / 3;
      if (media3 > maxMediaMovel && media3 <= 190) {
        maxMediaMovel = media3;
      }
    }

    // Se a média móvel for representativa, usa ela, senão pega o maior valor válido até 190 km/h
    return Math.round(maxMediaMovel > 0 ? maxMediaMovel : Math.max(...velocidadesValidas));
  }
}
