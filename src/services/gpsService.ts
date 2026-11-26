/**
 * Serviço de GPS e Rastreamento em Tempo Real
 * Rastreio contínuo por satélite mobile (watchPosition) e comunicação direta com Supabase e SQLite local
 */

import { supabaseApi, enviarPosicaoReal } from './supabaseApi';
import { gpsTrackerService, TrackerState, StartTrackingOptions } from './gpsTrackerService';

export { gpsTrackerService, enviarPosicaoReal };
export type { TrackerState, StartTrackingOptions };

export interface PosicaoRealPayload {
  veiculo_id: string | number;
  latitude: number;
  longitude: number;
  velocidade: number;
  rumo: number;
  origem: 'celular' | 'obd_bluetooth' | 'obd_4g' | string;
  precisao?: number;
  ignicao?: number | boolean;
  motorista_id?: string | number | null;
  motorista_nome?: string | null;
}

/**
 * Ativa o rastreio contínuo do GPS real do dispositivo (satélite de alta precisão)
 */
export function iniciarRastreioContinuo(
  veiculo_id: string | number,
  onPosicao?: (pos: PosicaoRealPayload) => void,
  onError?: (err: GeolocationPositionError) => void
): number | null {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    console.error('[gpsService] Geolocalização indisponível neste navegador.');
    return null;
  }

  const watchId = navigator.geolocation.watchPosition(
    async (position) => {
      const { latitude, longitude, heading, accuracy } = position.coords;
      const rawSpeed = position.coords.speed;
      const speedKmH = (rawSpeed !== null && !isNaN(rawSpeed) && rawSpeed > 0) 
        ? Math.round(rawSpeed * 3.6) 
        : 0;

      const payload: PosicaoRealPayload = {
        veiculo_id,
        latitude,
        longitude,
        velocidade: speedKmH,
        rumo: heading || 0,
        origem: 'celular',
        precisao: Math.round(accuracy)
      };

      try {
        await enviarPosicaoReal(payload);
        if (onPosicao) onPosicao(payload);
      } catch (e) {
        console.warn('[gpsService] Falha ao enviar posição real:', e);
      }
    },
    (error) => {
      console.error('Erro de GPS:', error.message);
      if (onError) onError(error);
    },
    {
      enableHighAccuracy: true, // Força uso do satélite GPS do telemóvel
      timeout: 10000,
      maximumAge: 0
    }
  );

  return watchId;
}

export function pararRastreioContinuo(watchId: number): void {
  if (typeof navigator !== 'undefined' && 'geolocation' in navigator && watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
  }
}
