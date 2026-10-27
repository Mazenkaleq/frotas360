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
   * Recebe pontos brutos de GPS e retorna a geometria cravada no asfalto
   */
  public static async ajustarNaMalhaViaria(pontos: Coordenada[]): Promise<Coordenada[]> {
    if (!pontos || pontos.length < 2) return pontos;

    // Se houver muitos pontos, faz uma amostragem equilibrada para não exceder limites de URL (máx 100 pontos por lote)
    const pontosFiltrados = this.amostrarPontos(pontos, 80);

    // Formato OSRM: lng,lat;lng,lat;lng,lat
    const coordinatesStr = pontosFiltrados
      .map(p => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
      .join(';');

    const url = `https://router.project-osrm.org/match/v1/driving/${coordinatesStr}?overview=full&geometries=geojson&steps=false&tidy=true`;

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
      console.warn('[SnapToRoad] Falha no matching da malha viária, utilizando interpolação nativa:', err);
    }

    // Fallback: se o serviço offline ou timeout ocorrer, retorna os pontos originais
    return pontos;
  }

  private static amostrarPontos(pontos: Coordenada[], maxPontos: number): Coordenada[] {
    if (pontos.length <= maxPontos) return pontos;
    const resultado: Coordenada[] = [pontos[0]];
    const step = (pontos.length - 1) / (maxPontos - 1);
    for (let i = 1; i < maxPontos - 1; i++) {
      resultado.push(pontos[Math.floor(i * step)]);
    }
    resultado.push(pontos[pontos.length - 1]);
    return resultado;
  }
}
