/**
 * Serviço de Map Matching (Snap to Roads)
 * Encaixa uma sequência de coordenadas brutas de GPS na malha viária real (ruas/avenidas).
 */

export interface Coordenada {
  lat: number;
  lng: number;
}

function calcularDistanciaMetrosLocal(a: Coordenada, b: Coordenada): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function limparCoordenadasConsecutivas(pontos: Coordenada[], minDistMetros: number = 1): Coordenada[] {
  if (!pontos || pontos.length === 0) return [];
  const validos = pontos.filter(
    p => p && !isNaN(Number(p.lat)) && !isNaN(Number(p.lng)) && (Number(p.lat) !== 0 || Number(p.lng) !== 0)
  );
  if (validos.length <= 2) return validos;

  const limpos: Coordenada[] = [validos[0]];
  for (let i = 1; i < validos.length - 1; i++) {
    const anterior = limpos[limpos.length - 1];
    if (calcularDistanciaMetrosLocal(anterior, validos[i]) >= minDistMetros) {
      limpos.push(validos[i]);
    }
  }
  const ultimo = validos[validos.length - 1];
  if (calcularDistanciaMetrosLocal(limpos[limpos.length - 1], ultimo) >= 0.5 || limpos.length === 1) {
    limpos.push(ultimo);
  }
  return limpos;
}

function concatenarSemDuplicatas(base: Coordenada[], proximos: Coordenada[], toleranciaMetros: number = 3): Coordenada[] {
  if (base.length === 0) return [...proximos];
  if (proximos.length === 0) return base;

  const ultimoBase = base[base.length - 1];
  let inicio = 0;

  // Encontra o melhor ponto de costura no início do próximo lote para evitar retrocesso/duplicata
  const limiteBusca = Math.min(proximos.length, 12);
  let melhorIdx = -1;
  let menorDist = Infinity;
  for (let i = 0; i < limiteBusca; i++) {
    const d = calcularDistanciaMetrosLocal(ultimoBase, proximos[i]);
    if (d < menorDist) {
      menorDist = d;
      melhorIdx = i;
    }
  }
  if (melhorIdx >= 0 && menorDist <= Math.max(toleranciaMetros, 25)) {
    inicio = melhorIdx + 1;
  }

  for (let i = inicio; i < proximos.length; i++) {
    const ultimo = base[base.length - 1];
    if (calcularDistanciaMetrosLocal(ultimo, proximos[i]) >= 0.5) {
      base.push(proximos[i]);
    }
  }
  return base;
}

function selecionarWaypointsRota(pontos: Coordenada[], maxWaypoints: number = 30): Coordenada[] {
  if (pontos.length <= maxWaypoints) return pontos;
  const selecionados: Coordenada[] = [pontos[0]];
  const passo = (pontos.length - 1) / (maxWaypoints - 1);
  for (let i = 1; i < maxWaypoints - 1; i++) {
    const idx = Math.round(i * passo);
    const candidato = pontos[idx];
    if (candidato && calcularDistanciaMetrosLocal(selecionados[selecionados.length - 1], candidato) >= 5) {
      selecionados.push(candidato);
    }
  }
  selecionados.push(pontos[pontos.length - 1]);
  return selecionados;
}

export class SnapToRoadService {
  /**
   * Suavização Catmull-Rom Spline para amortecer oscilações de GPS
   * quando não houver match na malha viária ou em áreas sem cobertura viária.
   */
  public static suavizarCatmullRom(pontos: Coordenada[], pontosPorSegmento: number = 4): Coordenada[] {
    if (!pontos || pontos.length < 2) return pontos;

    const passos = Math.max(2, pontosPorSegmento);

    // Mesmo com apenas 2 pontos, subdivide para evitar ligação seca sem densidade geométrica
    if (pontos.length === 2) {
      const [p1, p2] = pontos;
      const resultado2: Coordenada[] = [];
      for (let t = 0; t <= passos; t++) {
        const u = t / passos;
        resultado2.push({
          lat: p1.lat + (p2.lat - p1.lat) * u,
          lng: p1.lng + (p2.lng - p1.lng) * u
        });
      }
      return resultado2;
    }

    const resultado: Coordenada[] = [];

    for (let i = 0; i < pontos.length - 1; i++) {
      const p0 = pontos[Math.max(0, i - 1)];
      const p1 = pontos[i];
      const p2 = pontos[i + 1];
      const p3 = pontos[Math.min(pontos.length - 1, i + 2)];

      for (let t = 0; t < passos; t++) {
        const u = t / passos;
        const u2 = u * u;
        const u3 = u2 * u;

        // Fórmula padrão Catmull-Rom Spline
        const lat = 0.5 * (
          (2 * p1.lat) +
          (-p0.lat + p2.lat) * u +
          (2 * p0.lat - 5 * p1.lat + 4 * p2.lat - p3.lat) * u2 +
          (-p0.lat + 3 * p1.lat - 3 * p2.lat + p3.lat) * u3
        );

        const lng = 0.5 * (
          (2 * p1.lng) +
          (-p0.lng + p2.lng) * u +
          (2 * p0.lng - 5 * p1.lng + 4 * p2.lng - p3.lng) * u2 +
          (-p0.lng + 3 * p1.lng - 3 * p2.lng + p3.lng) * u3
        );

        resultado.push({ lat, lng });
      }
    }

    resultado.push(pontos[pontos.length - 1]);
    return resultado;
  }

  /**
   * Densifica trechos espaçados e aplica suavização Catmull-Rom preservando início e fim.
   * Evita que trechos com poucos pontos ou fallback sem OSRM virem uma única linha reta seca.
   */
  public static densificarESuavizar(
    pontos: Coordenada[],
    passoMaximoMetros: number = 18,
    pontosPorSegmento: number = 5
  ): Coordenada[] {
    const limpos = limparCoordenadasConsecutivas(pontos, 0.5);
    if (limpos.length < 2) return limpos;

    const ancoras: Coordenada[] = [limpos[0]];

    for (let i = 0; i < limpos.length - 1; i++) {
      const p1 = limpos[i];
      const p2 = limpos[i + 1];
      const dist = calcularDistanciaMetrosLocal(p1, p2);

      // Para vãos diagonais expressivos sem pontos intermediários, insere transição suave próxima à esquina
      const deltaLat = Math.abs(p2.lat - p1.lat);
      const deltaLng = Math.abs(p2.lng - p1.lng);
      const diagonalExpressiva = dist >= 35 && deltaLat >= 0.00014 && deltaLng >= 0.00014;

      const subTrecho: Coordenada[] = diagonalExpressiva
        ? [
            p1,
            {
              lat: p1.lat + (p2.lat - p1.lat) * 0.2,
              lng: p1.lng + (p2.lng - p1.lng) * 0.8
            },
            p2
          ]
        : [p1, p2];

      for (let s = 0; s < subTrecho.length - 1; s++) {
        const a = subTrecho[s];
        const b = subTrecho[s + 1];
        const distSub = calcularDistanciaMetrosLocal(a, b);
        const subdivisoes = Math.min(20, Math.max(1, Math.ceil(distSub / Math.max(5, passoMaximoMetros))));
        for (let k = 1; k <= subdivisoes; k++) {
          const frac = k / subdivisoes;
          ancoras.push({
            lat: a.lat + (b.lat - a.lat) * frac,
            lng: a.lng + (b.lng - a.lng) * frac
          });
        }
      }
    }

    const suavizados = this.suavizarCatmullRom(ancoras, Math.max(3, pontosPorSegmento));
    // Garante preservação exata dos extremos originais
    if (suavizados.length >= 2) {
      suavizados[0] = limpos[0];
      suavizados[suavizados.length - 1] = limpos[limpos.length - 1];
    }
    return suavizados;
  }

  private static async consultarOsrmMatch(
    pontos: Coordenada[],
    raioMetros: number,
    timeoutMs: number = 4500
  ): Promise<Coordenada[] | null> {
    if (pontos.length < 2) return null;

    const coordinatesStr = pontos
      .map(p => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
      .join(';');

    const radiusesStr = pontos.map(() => raioMetros).join(';');
    const url = `https://router.project-osrm.org/match/v1/driving/${coordinatesStr}?overview=full&geometries=geojson&steps=false&tidy=true&gaps=ignore&radiuses=${radiusesStr}`;

    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) return null;

      const data = await response.json();
      if (data.code === 'Ok' && Array.isArray(data.matchings) && data.matchings.length > 0) {
        const matchingCoords: Coordenada[] = [];
        data.matchings.forEach((m: any) => {
          if (m.geometry && Array.isArray(m.geometry.coordinates)) {
            m.geometry.coordinates.forEach((coord: [number, number]) => {
              matchingCoords.push({
                lat: coord[1],
                lng: coord[0]
              });
            });
          }
        });
        if (matchingCoords.length >= 2) {
          return matchingCoords;
        }
      }
    } catch {
      // Silencioso: tratado pela cadeia de fallbacks
    }
    return null;
  }

  private static async consultarOsrmRoute(
    pontos: Coordenada[],
    raioMetros: number = 65,
    timeoutMs: number = 4500
  ): Promise<Coordenada[] | null> {
    if (pontos.length < 2) return null;

    const waypoints = selecionarWaypointsRota(pontos, 25);
    if (waypoints.length < 2) return null;

    const coordinatesStr = waypoints
      .map(p => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
      .join(';');
    const radiusesStr = waypoints.map(() => raioMetros).join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coordinatesStr}?overview=full&geometries=geojson&steps=false&continue_straight=false&radiuses=${radiusesStr}`;

    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) return null;

      const data = await response.json();
      const rota = data.code === 'Ok' && Array.isArray(data.routes) ? data.routes[0] : null;
      if (rota?.geometry && Array.isArray(rota.geometry.coordinates) && rota.geometry.coordinates.length >= 2) {
        const distLinhaReta = waypoints.reduce((acc, pt, idx) => {
          if (idx === 0) return 0;
          return acc + calcularDistanciaMetrosLocal(waypoints[idx - 1], pt);
        }, 0);
        const distRota = Number(rota.distance) || 0;
        // Proteção contra desvios absurdos em áreas sem cobertura viária mapeada
        if (distRota > 0 && distRota > Math.max(600, distLinhaReta * 4.5)) {
          return null;
        }
        return rota.geometry.coordinates.map((coord: [number, number]) => ({
          lat: coord[1],
          lng: coord[0]
        }));
      }
    } catch {
      // Silencioso: tratado pelo fallback de suavização
    }
    return null;
  }

  /**
   * Tenta ajustar um lote na malha viária com tolerância progressiva de raio,
   * fallback para roteamento viário (/route) e divisão progressiva em sub-trechos.
   */
  private static async ajustarLoteComFallback(pontos: Coordenada[], profundidade: number = 0): Promise<{ casado: boolean; coords: Coordenada[] }> {
    const limpos = limparCoordenadasConsecutivas(pontos, 1);
    if (limpos.length < 2) {
      return { casado: false, coords: limpos };
    }

    // 1. Tentativa padrão OSRM Match (raio 35m)
    const match35 = await this.consultarOsrmMatch(limpos, 35, 4500);
    if (match35 && match35.length >= 2) {
      return { casado: true, coords: match35 };
    }

    // 2. Tentativa com raio ampliado (65m) para tolerar pequenas oscilações de precisão GPS
    const match65 = await this.consultarOsrmMatch(limpos, 65, 4500);
    if (match65 && match65.length >= 2) {
      return { casado: true, coords: match65 };
    }

    // 3. Fallback viário via OSRM Route (excelente para trechos espaçados ou com poucas amostras)
    const rotaViaria = await this.consultarOsrmRoute(limpos, 75, 4500);
    if (rotaViaria && rotaViaria.length >= 2) {
      return { casado: true, coords: rotaViaria };
    }

    // 4. Fallback progressivo em sub-trechos caso o lote completo falhe no OSRM
    if (profundidade < 2 && limpos.length >= 6) {
      const meio = Math.floor(limpos.length / 2);
      const primeiraMetade = limpos.slice(0, meio + 1);
      const segundaMetade = limpos.slice(meio);

      const [resA, resB] = await Promise.all([
        this.ajustarLoteComFallback(primeiraMetade, profundidade + 1),
        this.ajustarLoteComFallback(segundaMetade, profundidade + 1)
      ]);

      if (resA.casado || resB.casado) {
        const combinado = concatenarSemDuplicatas([...resA.coords], resB.coords, 5);
        if (combinado.length >= 2) {
          return { casado: true, coords: combinado };
        }
      }
    }

    // 5. Fallback geométrico denso e suavizado quando offline ou sem malha viária disponível
    return {
      casado: false,
      coords: this.densificarESuavizar(limpos, 18, 5)
    };
  }

  /**
   * Recebe pontos brutos de GPS e retorna a geometria cravada no asfalto
   */
  public static async ajustarNaMalhaViaria(pontos: Coordenada[]): Promise<Coordenada[]> {
    if (!pontos || pontos.length < 2) return pontos;

    const limpos = limparCoordenadasConsecutivas(pontos, 1);
    if (limpos.length < 2) return pontos;

    // Se houver mais de 70 pontos, fatia em lotes para processar a rota completa sem exceder limites de URL
    if (limpos.length > 70) {
      return this.ajustarNaMalhaViariaLongo(limpos);
    }

    const res = await this.ajustarLoteComFallback(limpos, 0);
    if (res.casado && res.coords.length >= 2) {
      console.log(`[SnapToRoad] Rota ajustada com sucesso: ${limpos.length} pontos brutos -> ${res.coords.length} pontos em vias.`);
      return res.coords;
    }

    return res.coords.length >= 2 ? res.coords : this.densificarESuavizar(limpos, 18, 5);
  }

  /**
   * Processa trajetos longos em lotes com sobreposição para manter continuidade
   */
  private static async ajustarNaMalhaViariaLongo(pontos: Coordenada[]): Promise<Coordenada[]> {
    const chunk = 60;
    const sobreposicao = 4;
    let resultado: Coordenada[] = [];

    for (let i = 0; i < pontos.length; i += (chunk - sobreposicao)) {
      const lote = pontos.slice(i, i + chunk);
      if (lote.length < 2) continue;

      const ajustados = await this.ajustarNaMalhaViaria(lote);
      resultado = concatenarSemDuplicatas(resultado, ajustados, 5);

      if (i + chunk >= pontos.length) break;
    }

    return resultado.length >= 2 ? resultado : this.densificarESuavizar(pontos, 18, 5);
  }
}
