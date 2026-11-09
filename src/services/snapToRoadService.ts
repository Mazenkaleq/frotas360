/**
 * Serviço de Map Matching (Snap to Roads)
 * Encaixa uma sequência de coordenadas brutas de GPS na malha viária real (ruas/avenidas).
 */

export interface Coordenada {
  lat: number;
  lng: number;
}

export class SnapToRoadService {
  /**
   * Suavização Catmull-Rom Spline para amortecer oscilações de GPS
   * quando não houver match na malha viária ou em áreas sem cobertura viária.
   */
  public static suavizarCatmullRom(pontos: Coordenada[], pontosPorSegmento: number = 4): Coordenada[] {
    if (!pontos || pontos.length < 3) return pontos;

    const resultado: Coordenada[] = [];

    for (let i = 0; i < pontos.length - 1; i++) {
      const p0 = pontos[Math.max(0, i - 1)];
      const p1 = pontos[i];
      const p2 = pontos[i + 1];
      const p3 = pontos[Math.min(pontos.length - 1, i + 2)];

      for (let t = 0; t < pontosPorSegmento; t++) {
        const u = t / pontosPorSegmento;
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
   * Recebe pontos brutos de GPS e retorna a geometria cravada no asfalto
   */
  public static async ajustarNaMalhaViaria(pontos: Coordenada[]): Promise<Coordenada[]> {
    if (!pontos || pontos.length < 2) return pontos;

    // Se houver mais de 70 pontos, fatia em lotes para processar a rota completa sem exceder limites de URL
    if (pontos.length > 70) {
      return this.ajustarNaMalhaViariaLongo(pontos);
    }

    // Formato OSRM: lng,lat;lng,lat;lng,lat
    const coordinatesStr = pontos
      .map(p => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
      .join(';');

    const url = `https://router.project-osrm.org/match/v1/driving/${coordinatesStr}?overview=full&geometries=geojson&steps=false&tidy=true&radiuses=${pontos.map(() => 35).join(';')}`;

    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`OSRM HTTP error: ${response.status}`);
      
      const data = await response.json();

      if (data.code === 'Ok' && data.matchings && data.matchings.length > 0) {
        const matchingCoords: Coordenada[] = [];
        data.matchings.forEach((m: any) => {
          if (m.geometry && m.geometry.coordinates) {
            m.geometry.coordinates.forEach((coord: [number, number]) => {
              matchingCoords.push({
                lat: coord[1],
                lng: coord[0]
              });
            });
          }
        });

        if (matchingCoords.length > 0) {
          console.log(`[SnapToRoad] Rota ajustada com sucesso: ${pontos.length} pontos brutos -> ${matchingCoords.length} pontos em vias.`);
          return matchingCoords;
        }
      }
    } catch (err) {
      console.warn('[SnapToRoad] Falha no matching da malha viária, utilizando suavização spline:', err);
    }

    // Fallback: se o serviço offline, área rural ou timeout ocorrer, retorna os pontos com suavização spline
    return this.suavizarCatmullRom(pontos);
  }

  /**
   * Processa trajetos longos em lotes com sobreposição para manter continuidade
   */
  private static async ajustarNaMalhaViariaLongo(pontos: Coordenada[]): Promise<Coordenada[]> {
    const chunk = 60;
    const sobreposicao = 10;
    const resultado: Coordenada[] = [];

    for (let i = 0; i < pontos.length; i += (chunk - sobreposicao)) {
      const lote = pontos.slice(i, i + chunk);
      if (lote.length < 2) continue;

      const ajustados = await this.ajustarNaMalhaViaria(lote);
      if (resultado.length === 0) {
        ajustados.forEach(c => resultado.push(c));
      } else {
        // Pula os primeiros para evitar duplicatas da sobreposição
        const pular = Math.min(sobreposicao, ajustados.length - 1);
        for (let j = pular; j < ajustados.length; j++) {
          resultado.push(ajustados[j]);
        }
      }

      if (i + chunk >= pontos.length) break;
    }

    return resultado.length > 0 ? resultado : this.suavizarCatmullRom(pontos);
  }
}
