import { PontoOfflineFila, TipoFonteRastreamento } from '../types';
import { supabaseApi } from './supabaseApi';
import { obdBluetoothService } from './obdBluetoothService';
import { telemetriaService, filtrarPontoValido, calcularHaversineMetros, getTenantAtivoConsistente } from './telemetriaService';
import { telemetriaQueue } from './telemetriaQueue';
import { sqliteStorage } from './sqliteStorageService';
import { SnapToRoadService } from './snapToRoadService';

export { SnapToRoadService, filtrarPontoValido };

export interface TrackerState {
  isTracking: boolean;
  isPaused: boolean;
  pauseReason: 'bluetooth_desconectado' | 'inatividade_gps' | null;
  veiculoId: string | number | null;
  motoristaId: string | number | null;
  motoristaNome: string | null;
  sessaoId?: string | number | null;
  deviceUuid: string | null;
  fonteDado: 'celular' | 'obd_bluetooth';
  bluetoothConnected: boolean;
  bluetoothDeviceName: string | null;
  isOnline: boolean;
  queueLength: number;
  syncInProgress: boolean;
  lastPoint: PontoOfflineFila | null;
  gpsError: string | null;
}

export interface StartTrackingOptions {
  motoristaId?: string | number | null;
  motoristaNome?: string | null;
  sessaoId?: string | number | null;
  tenantId?: string | number | null;
  deviceUuid?: string;
  tipoFonte?: TipoFonteRastreamento;
  nomeBluetooth?: string;
  velocidadeMinima?: number;
  /**
   * Quando true, mantém trackerState, OBD2 Bluetooth e UI atualizados, mas delega
   * a gravação em historico_posicoes / telemetriaQueue exclusivamente ao emissor principal
   * (evita duplo watchPosition emitindo pacotes fantasmas sem odômetro no mesmo segundo UTC).
   */
  desativarPersistenciaHistorico?: boolean;
}

type TrackerListener = (state: TrackerState) => void;

const QUEUE_STORAGE_KEY = 'frotas360_offline_queue';
const DEVICE_UUID_STORAGE_KEY = 'frotas360_driver_device_uuid';

/**
 * Calcula a distância em metros entre duas coordenadas geográficas (Fórmula de Haversine)
 */
export function calcularDistanciaMetros(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // Raio da Terra em metros
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

/**
 * Obtém ou inicializa o identificador único e persistente da sessão do condutor/aparelho
 */
export function getOrCreateDeviceUuid(): string {
  if (typeof window === 'undefined') return 'DEV-BROWSER-01';
  let id = localStorage.getItem(DEVICE_UUID_STORAGE_KEY);
  if (!id) {
    id = `DEV-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    localStorage.setItem(DEVICE_UUID_STORAGE_KEY, id);
  }
  return id;
}

/**
 * Serviço Singleton de Rastreamento GPS Mobile & Hardware Flexível
 * - Suporta Rastreamento Celular (GPS) e OBD2 Bluetooth (ELM327)
 * - Fila offline tolerante a falhas com sincronização automática com Supabase / SQLite local
 * - Filtros de Segurança: Descarte de oscilações (drift < 4 km/h), auto-pause inatividade (10 min)
 *   e auto-pause imediato na desconexão do Bluetooth (>5m a 8m de distância)
 */
class GpsTrackerService {
  private static instance: GpsTrackerService;
  private watchId: number | null = null;
  private veiculoId: string | number | null = null;
  private motoristaId: string | number | null = null;
  private motoristaNome: string | null = null;
  private sessaoId: string | number | null = null;
  private tenantId: string | number | null = null;
  private lastOfflineEnqueueTime: number = 0;
  private deviceUuid: string = getOrCreateDeviceUuid();
  private fonteDado: 'celular' | 'obd_bluetooth' = 'celular';
  private bluetoothConnected: boolean = false;
  private bluetoothDeviceName: string | null = null;

  private isTracking: boolean = false;
  private isPaused: boolean = false;
  private pauseReason: 'bluetooth_desconectado' | 'inatividade_gps' | null = null;
  private desativarPersistenciaHistorico: boolean = false;
  private lastMovementTime: number = Date.now();
  private lastMovementLat: number | null = null;
  private lastMovementLng: number | null = null;
  private ultimoPontoValidoAntiSalto: { lat: number; lng: number; timestamp: number } | null = null;
  private velocidadeMinima: number = 2.0;
  private trackingStartTime: number = 0;

  private syncInProgress: boolean = false;
  private queue: PontoOfflineFila[] = [];
  private lastPoint: PontoOfflineFila | null = null;
  private gpsError: string | null = null;
  private listeners: Set<TrackerListener> = new Set();
  private onPositionUpdateCallback?: (ponto: PontoOfflineFila) => void;
  private obdUnsubscribe?: () => void;

  private constructor() {
    this.queue = this.carregarFilaLocal();
    this.setupNetworkListeners();
    this.setupObdListeners();

    if (typeof window !== 'undefined' && navigator.onLine && this.queue.length > 0) {
      setTimeout(() => this.sincronizarFila(), 2000);
    }
  }

  public static getInstance(): GpsTrackerService {
    if (!GpsTrackerService.instance) {
      GpsTrackerService.instance = new GpsTrackerService();
    }
    return GpsTrackerService.instance;
  }

  public setOnPositionUpdateCallback(cb: (ponto: PontoOfflineFila) => void): void {
    this.onPositionUpdateCallback = cb;
  }

  private setupNetworkListeners(): void {
    if (typeof window === 'undefined') return;

    const dispararDrenagemReconexao = (origem: string) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      console.log(`🌐 [GpsTrackerService] Reconexão/retorno detectado (${origem}). Disparando sincronização imediata...`);
      this.notify();
      this.sincronizarFila().catch(() => {});
      telemetriaQueue.drenarFilaCompletaAoReconectar().catch(() => {});
    };

    window.addEventListener('online', () => {
      dispararDrenagemReconexao('evento online');
    });

    window.addEventListener('offline', () => {
      console.warn('⚠️ [GpsTrackerService] Dispositivo offline. Acumulando posições na fila...');
      this.notify();
    });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && (typeof navigator === 'undefined' || navigator.onLine)) {
          dispararDrenagemReconexao('visibilitychange visible');
        }
      });
    }
  }

  private setupObdListeners(): void {
    this.obdUnsubscribe = obdBluetoothService.subscribe((telemetria) => {
      if (telemetria.status === 'conectado_bluetooth' || telemetria.status === 'emulado') {
        this.bluetoothConnected = true;
        this.bluetoothDeviceName = telemetria.dispositivoNome;
        if (this.fonteDado === 'celular') {
          this.fonteDado = 'obd_bluetooth';
        }
        if (this.pauseReason === 'bluetooth_desconectado') {
          this.isPaused = false;
          this.pauseReason = null;
        }
        if (this.lastPoint) {
          const vel = telemetria.velocidade > 0 ? telemetria.velocidade : this.lastPoint.velocidade;
          const metricas = telemetriaService.calcularMetricas({
            maf_gs: telemetria.maf > 0 ? telemetria.maf : undefined,
            velocidade_kmh: vel,
            rpm: telemetria.rpm,
            temperatura_motor: telemetria.temperaturaMotor > 0 ? telemetria.temperaturaMotor : (this.lastPoint.temperatura_motor ?? 85),
            nivel_combustivel_pct: telemetria.nivelCombustivel > 0 ? telemetria.nivelCombustivel : (this.lastPoint.nivel_combustivel ?? 68),
            tensao_bateria_v: telemetria.tensaoBateria > 0 ? telemetria.tensaoBateria : (this.lastPoint.tensao_bateria ?? 13.8),
            ignicao: telemetria.rpm > 300 || vel >= 2
          });
          this.lastPoint = {
            ...this.lastPoint,
            rpm: telemetria.rpm,
            velocidade: vel,
            temperatura_motor: telemetria.temperaturaMotor > 0 ? telemetria.temperaturaMotor : this.lastPoint.temperatura_motor,
            tensao_bateria: telemetria.tensaoBateria > 0 ? telemetria.tensaoBateria : this.lastPoint.tensao_bateria,
            consumo_lh: metricas.consumo_lh,
            km_l: metricas.km_l
          };
        }
        this.notify();
        return;
      }

      if (this.fonteDado !== 'obd_bluetooth' || !this.isTracking) return;

      if (telemetria.status === 'desconectado') {
        if (this.bluetoothConnected) {
          console.warn('⚠️ [GpsTrackerService] Scanner OBD2 desconectado temporariamente. Mantendo rastreamento GPS e persistência ativos enquanto o link reconecta.');
          this.bluetoothConnected = false;
          this.notify();
          // Tenta reconexão com backoff progressivo automaticamente
          obdBluetoothService.agendarProximaReconexao();
        }
      }
    });
  }

  private carregarFilaLocal(): PontoOfflineFila[] {
    try {
      const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {
      console.warn('[GpsTrackerService] Falha ao ler fila offline:', e);
    }
    return [];
  }

  private salvarFilaLocal(): void {
    try {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(this.queue));
    } catch (e) {
      console.warn('[GpsTrackerService] Falha ao persistir fila offline:', e);
    }
  }

  public subscribe(listener: TrackerListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const state = this.getState();
    this.listeners.forEach(fn => fn(state));
  }

  public getState(): TrackerState {
    return {
      isTracking: this.isTracking,
      isPaused: this.isPaused,
      pauseReason: this.pauseReason,
      veiculoId: this.veiculoId,
      motoristaId: this.motoristaId,
      motoristaNome: this.motoristaNome,
      sessaoId: this.sessaoId,
      deviceUuid: this.deviceUuid,
      fonteDado: this.fonteDado,
      bluetoothConnected: this.bluetoothConnected,
      bluetoothDeviceName: this.bluetoothDeviceName,
      isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
      queueLength: this.queue.length,
      syncInProgress: this.syncInProgress,
      lastPoint: this.lastPoint,
      gpsError: this.gpsError
    };
  }

  /**
   * Inicia o rastreamento contínuo (Assumir Viatura / Iniciar Turno)
   * Suporta Celular GPS e OBD2 Bluetooth
   */
  public async startTracking(
    veiculoId: string | number,
    options?: StartTrackingOptions
  ): Promise<{ success: boolean; error?: string }> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      const err = 'Geolocalização não é suportada neste navegador ou dispositivo.';
      this.gpsError = err;
      this.notify();
      return { success: false, error: err };
    }

    // Evita dupla inicialização de listener watchPosition caso startTracking seja chamado novamente
    if (this.watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }

    this.veiculoId = veiculoId;
    this.motoristaId = options?.motoristaId || null;
    this.motoristaNome = options?.motoristaNome || null;
    this.sessaoId = options?.sessaoId || null;
    this.tenantId = options?.tenantId || getTenantAtivoConsistente();
    this.lastOfflineEnqueueTime = 0;
    this.deviceUuid = options?.deviceUuid || getOrCreateDeviceUuid();
    this.velocidadeMinima = options?.velocidadeMinima ?? 2.0;
    this.desativarPersistenciaHistorico = Boolean(options?.desativarPersistenciaHistorico);
    this.gpsError = null;
    this.isPaused = false;
    this.pauseReason = null;
    this.lastMovementTime = Date.now();
    this.trackingStartTime = Date.now();
    this.lastMovementLat = null;
    this.lastMovementLng = null;
    this.ultimoPontoValidoAntiSalto = null;

    // Se a viatura utilizar OBD2 Bluetooth (ELM327)
    if (options?.tipoFonte === 'obd_bluetooth') {
      this.fonteDado = 'obd_bluetooth';
      // Tenta apenas reconexão silenciosa com dispositivos previamente autorizados sem abrir popup do navegador
      obdBluetoothService.autoReconectar().then((reconnected: boolean) => {
        this.bluetoothConnected = !!reconnected;
        if (reconnected) {
          const telemetria = obdBluetoothService.getTelemetria();
          this.bluetoothDeviceName = telemetria.dispositivoNome || 'OBD2 ELM327';
        }
      }).catch(() => {
        this.bluetoothConnected = false;
      });
    } else {
      this.fonteDado = 'celular';
      this.bluetoothConnected = false;
      this.bluetoothDeviceName = null;
    }

    // Garante que o Foreground Service e WakeLock de CPU nativo estejam ativos
    telemetriaService.ativarWakeLock().catch(() => {});

    return new Promise((resolve) => {
      try {
        this.watchId = navigator.geolocation.watchPosition(
          (pos) => {
            this.handlePositionSuccess(pos);
            if (!this.isTracking) {
              this.isTracking = true;
              this.notify();
              resolve({ success: true });
            }
          },
          (err) => {
            this.handlePositionError(err);
            if (!this.isTracking) {
              resolve({ success: false, error: this.gpsError || 'Erro ao obter GPS' });
            }
          },
          {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 0
          }
        );
      } catch (err: any) {
        const msg = err?.message || 'Falha ao acessar serviço de GPS.';
        this.gpsError = msg;
        this.notify();
        resolve({ success: false, error: msg });
      }
    });
  }

  /**
   * Finaliza o turno e encerra captura de GPS e conexão Bluetooth
   */
  public stopTracking(): void {
    if (this.watchId !== null && typeof navigator !== 'undefined') {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }

    if (this.fonteDado === 'obd_bluetooth') {
      obdBluetoothService.desconectar();
    }

    // Libera o WakeLock do sistema e Foreground Service
    telemetriaService.liberarWakeLock().catch(() => {});

    this.isTracking = false;
    this.isPaused = false;
    this.pauseReason = null;
    this.desativarPersistenciaHistorico = false;
    this.veiculoId = null;
    this.motoristaId = null;
    this.motoristaNome = null;
    this.sessaoId = null;
    this.tenantId = null;
    this.lastOfflineEnqueueTime = 0;
    this.bluetoothConnected = false;
    this.bluetoothDeviceName = null;
    this.gpsError = null;
    this.lastMovementLat = null;
    this.lastMovementLng = null;
    this.ultimoPontoValidoAntiSalto = null;
    this.queue = [];
    this.salvarFilaLocal();
    this.lastPoint = null;
    telemetriaQueue.limparTodaFila().catch(() => {});
    this.notify();
    console.log('[GpsTrackerService] Turno de condução encerrado. Viatura liberada.');
  }

  private handlePositionSuccess(pos: GeolocationPosition): void {
    if (!this.veiculoId) return;

    // Regra Absoluta: Durante a corrida ativa, a captura e persistência de GPS nunca são suspensas por perda de OBD2
    // Se o OBD2 estiver temporariamente desconectado, o GPS continua enviando normalmente enquanto o Bluetooth reconecta

    // Filtro Anti-Cold Start: nos primeiros 3 segundos, aguarda GPS fix estável (< 25m)
    const tempoDesdeInicioMs = Date.now() - (this.trackingStartTime || 0);
    const precisaoAtual = Number(pos.coords.accuracy) || 999;
    if (tempoDesdeInicioMs < 3000 && precisaoAtual > 25) {
      console.log(`⏳ [GpsTrackerService] Aguardando GPS Fix estável (Cold Start: precisão atual ${Math.round(precisaoAtual)}m > 25m)...`);
      return;
    }

    const currentLat = pos.coords.latitude;
    const currentLng = pos.coords.longitude;

    // Trava Estrita Anti-Teletransporte e Anti-Ruído
    const pontoValido = filtrarPontoValido(
      { lat: currentLat, lng: currentLng, acuracia: precisaoAtual },
      this.ultimoPontoValidoAntiSalto
    );

    if (!pontoValido) {
      return;
    }

    this.ultimoPontoValidoAntiSalto = {
      lat: currentLat,
      lng: currentLng,
      timestamp: Date.now()
    };

    const now = Date.now();
    const rawSpeed = pos.coords.speed;
    const speedGpsBruta = (rawSpeed !== null && rawSpeed !== undefined && !isNaN(rawSpeed) && rawSpeed >= 0)
      ? +(rawSpeed * 3.6).toFixed(1)
      : 0;

    // Fallback de velocidade via deslocamento Haversine / deltaT caso coords.speed venha ausente ou zerado em movimento
    let velHaversineFallback = 0;
    if (this.lastPoint && this.lastPoint.capturado_em) {
      const prevMs = new Date(this.lastPoint.capturado_em).getTime();
      const dtSeg = (now - prevMs) / 1000;
      if (dtSeg >= 0.5 && dtSeg <= 15) {
        const dM = calcularDistanciaMetros(Number(this.lastPoint.latitude), Number(this.lastPoint.longitude), currentLat, currentLng);
        if (dM >= 2 && precisaoAtual <= 80) {
          velHaversineFallback = Math.min(130, +((dM / dtSeg) * 3.6).toFixed(1));
        }
      }
    }

    // Corte suave de ruído de satélite (< 1.5 km/h); usa fallback Haversine se coords.speed estiver ausente/baixo
    const velGpsCandidata = speedGpsBruta >= 1.5 ? speedGpsBruta : Math.max(speedGpsBruta, velHaversineFallback);
    const velocidadeGpsTratada = velGpsCandidata < 1.5 ? 0 : velGpsCandidata;

    // Spike Filter: descarta leituras de antena acima de 130 km/h
    if (speedGpsBruta > 130) {
      return;
    }

    const obdCheck = obdBluetoothService.getTelemetria();
    const isObdConectado = (obdCheck.status === 'conectado_bluetooth' || obdCheck.status === 'emulado');
    const velObdCheck = isObdConectado ? (obdCheck.velocidade || 0) : 0;

    // Prioriza OBD2 quando responder velocidade válida (> 0); se ECU não responder velocidade (0)
    // mas o GPS indicar deslocamento real (>= 1.5 km/h), faz fallback imediato para GPS (coords.speed * 3.6 / Haversine)
    let velocidadeKmH = velObdCheck > 0
      ? Math.round(velObdCheck)
      : Math.round(velocidadeGpsTratada);

    let distFromLastMove = 0;
    if (this.lastMovementLat !== null && this.lastMovementLng !== null) {
      distFromLastMove = calcularDistanciaMetros(this.lastMovementLat, this.lastMovementLng, currentLat, currentLng);
      // Só trava oscilação estática quando OBD2 reporta 0 E o GPS também não indica deslocamento real
      if (isObdConectado && velObdCheck === 0 && velocidadeGpsTratada < 1.5 && distFromLastMove < 5) {
        distFromLastMove = 0;
        velocidadeKmH = 0;
      } else if (distFromLastMove >= 3 && velocidadeKmH >= 1.5) {
        this.lastMovementTime = now;
        this.lastMovementLat = currentLat;
        this.lastMovementLng = currentLng;
        if (this.pauseReason === 'inatividade_gps') {
          this.isPaused = false;
          this.pauseReason = null;
        }
      }
    } else {
      this.lastMovementTime = now;
      this.lastMovementLat = currentLat;
      this.lastMovementLng = currentLng;
      distFromLastMove = 999;
    }

    this.gpsError = null;
    const capturadoEmIso = new Date(pos.timestamp || Date.now()).toISOString();

    let rpm: number | undefined = undefined;
    let tempMotor: number | undefined = undefined;
    let tensaoBateria: number | undefined = undefined;
    let mafGs: number | undefined = undefined;
    let nivelCombustivel: number | undefined = undefined;

    // Se conectado ao OBD2 Bluetooth, aproveita a telemetria em tempo real da ECU
    let obdStatus = 'desconectado';
    if (this.fonteDado === 'obd_bluetooth') {
      const obd = obdBluetoothService.getTelemetria();
      obdStatus = obd.status;
      if (obd.rpm > 0) rpm = obd.rpm;
      if (obd.temperaturaMotor > 0) tempMotor = obd.temperaturaMotor;
      if (obd.tensaoBateria > 0) tensaoBateria = obd.tensaoBateria;
      if (obd.velocidade > 0) velocidadeKmH = obd.velocidade;
      if (obd.maf > 0) mafGs = obd.maf;
      if (obd.nivelCombustivel > 0) nivelCombustivel = obd.nivelCombustivel;
    }

    // Regra Crítica: Se OBD2 desconectado ou rpm === 0 e velocidade < 4, veículo está parado
    const ignicaoReal: number = (this.fonteDado === 'obd_bluetooth')
      ? (obdStatus === 'desconectado' || (rpm ?? 0) === 0 ? (velocidadeKmH >= 4 ? 1 : 0) : ((rpm ?? 0) > 400 || velocidadeKmH >= 4 ? 1 : 0))
      : (velocidadeKmH >= 4 ? 1 : 1); // no celular, durante turno ativo, ignição é 1

    const statusOperacionalReal = (velocidadeKmH >= 5 && ignicaoReal === 1)
      ? 'em_transito'
      : (ignicaoReal === 1 ? 'parado_ligado' : 'desligado');

    const metricas = this.fonteDado === 'obd_bluetooth' ? telemetriaService.calcularMetricas({
      maf_gs: mafGs,
      velocidade_kmh: velocidadeKmH,
      rpm: rpm ?? 0,
      temperatura_motor: tempMotor ?? (ignicaoReal === 1 ? 85 : 0),
      nivel_combustivel_pct: nivelCombustivel ?? 68,
      tensao_bateria_v: tensaoBateria ?? (ignicaoReal === 1 ? 14.1 : 12.6),
      ignicao: ignicaoReal === 1
    }) : null;

    // Filtro Anti-Duplicidade imediato por (sessao_id + segundo UTC) ou mesma coordenada em < 500ms
    if (this.lastPoint && String(this.lastPoint.sessao_id || '') === String(this.sessaoId || '')) {
      const ultTimeMs = this.lastPoint.capturado_em ? new Date(this.lastPoint.capturado_em).getTime() : 0;
      const curTimeMs = new Date(capturadoEmIso).getTime();
      const mesmoSegundoUtc = Math.floor(curTimeMs / 1000) === Math.floor(ultTimeMs / 1000);
      const diffT = Math.abs(curTimeMs - ultTimeMs);
      const diffLa = Math.abs(pos.coords.latitude - Number(this.lastPoint.latitude));
      const diffLo = Math.abs(pos.coords.longitude - Number(this.lastPoint.longitude));
      if (mesmoSegundoUtc || ((diffT < 500 || diffT === 0) && diffLa < 0.00003 && diffLo < 0.00003)) {
        return;
      }
    }

    const tenantIdConsistente = getTenantAtivoConsistente(this.tenantId);
    const precisaoArredondada = Math.round(pos.coords.accuracy);
    const ponto: PontoOfflineFila = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `pt-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      veiculo_id: this.veiculoId,
      tenant_id: tenantIdConsistente,
      motorista_id: this.motoristaId,
      motorista_nome: this.motoristaNome,
      sessao_id: this.sessaoId,
      device_uuid: this.deviceUuid,
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      velocidade: velocidadeKmH,
      rumo: pos.coords.heading || 0,
      precisao: precisaoArredondada,
      precisao_gps: precisaoArredondada,
      ignicao: ignicaoReal,
      temperatura_motor: tempMotor ?? (ignicaoReal === 1 ? 85 : 0),
      rpm: rpm ?? 0,
      tensao_bateria: tensaoBateria,
      nivel_combustivel: nivelCombustivel,
      maf_gs: mafGs,
      consumo_lh: metricas?.consumo_lh,
      km_l: metricas?.km_l,
      capturado_em: capturadoEmIso,
      fonte_dado: this.fonteDado
    };

    this.lastPoint = ponto;

    // Filtro Cinemático de Localização (Online vs Modo Offline Resiliente - BUILD-302):
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    const precisaoSatelite = Number(pos.coords.accuracy) || 999;
    const tempoSemFixMs = now - (this.lastMovementTime || now);
    const precisaoConfiavel = isOffline
      ? precisaoSatelite <= 80
      : (precisaoSatelite <= 45 || (precisaoSatelite <= 65 && tempoSemFixMs > 12000));
    const heartbeatOfflineAtivo = isOffline && Boolean(this.sessaoId) && (now - this.lastOfflineEnqueueTime >= 10000);
    const isDeslocamentoReal = isOffline
      ? (((velocidadeKmH >= 1.0) || (distFromLastMove >= 2)) && precisaoConfiavel) || (heartbeatOfflineAtivo && precisaoConfiavel)
      : ((velocidadeKmH >= 2.0) && (distFromLastMove >= 4) && precisaoConfiavel);

    // 1. Persiste na fila/SQLite quando este serviço é o emissor principal OU em heartbeat offline resiliente
    if (!this.desativarPersistenciaHistorico && isDeslocamentoReal) {
      if (isOffline) {
        this.lastOfflineEnqueueTime = now;
      }
      this.queue.push(ponto);
      this.salvarFilaLocal();

      if (isOffline) {
        telemetriaQueue.enfileirarPonto(ponto).catch(e => console.warn('[GpsTrackerService] Erro ao enfileirar offline na telemetriaQueue:', e));
      }

      // Persistência imediata blindada no SQLite nativo local (pontos_trajeto)
      if (this.sessaoId) {
        sqliteStorage.salvarPontoOfflineSeguro({
          sessaoId: String(this.sessaoId),
          lat: ponto.latitude,
          lng: ponto.longitude,
          timestamp: now
        }).catch(() => {});
      }
    } else if (this.desativarPersistenciaHistorico && isOffline && isDeslocamentoReal && this.sessaoId) {
      // Quando PainelCondutorNativo é o emissor principal online, garante captura offline resiliente
      // na telemetriaQueue/SQLite (deduplicada por sessao_id + segundo UTC mantendo registros mais completos)
      this.lastOfflineEnqueueTime = now;
      telemetriaQueue.enfileirarPonto(ponto).catch(() => {});
      sqliteStorage.salvarPontoOfflineSeguro({
        sessaoId: String(this.sessaoId),
        lat: ponto.latitude,
        lng: ponto.longitude,
        timestamp: now
      }).catch(() => {});
    }

    // 2. Dispara callback para atualização instantânea no CCO
    if (this.onPositionUpdateCallback) {
      this.onPositionUpdateCallback(ponto);
    }

    this.notify();

    // Sincroniza apenas quando a persistência deste serviço estiver habilitada
    if (!this.desativarPersistenciaHistorico && typeof navigator !== 'undefined' && navigator.onLine) {
      if ((isDeslocamentoReal || this.queue.length >= 1) && !this.syncInProgress) {
        this.sincronizarFila();
      }
    }
  }

  /**
   * Métodos auxiliares para simulação e validação dos filtros de segurança em testes
   */
  public simularDesconexaoBluetooth(desconectar: boolean): void {
    if (this.fonteDado !== 'obd_bluetooth') return;
    if (desconectar) {
      this.bluetoothConnected = false;
      this.isPaused = true;
      this.pauseReason = 'bluetooth_desconectado';
    } else {
      this.bluetoothConnected = true;
      this.isPaused = false;
      this.pauseReason = null;
    }
    this.notify();
  }

  public simularInatividade(pausar: boolean): void {
    if (pausar) {
      this.isPaused = true;
      this.pauseReason = 'inatividade_gps';
    } else {
      this.isPaused = false;
      this.pauseReason = null;
      this.lastMovementTime = Date.now();
    }
    this.notify();
  }

  private handlePositionError(err: GeolocationPositionError): void {
    let msg = 'Erro ao obter localização GPS.';
    switch (err.code) {
      case err.PERMISSION_DENIED:
        msg = 'Permissão de GPS necessária. Ative o acesso à localização.';
        break;
      case err.POSITION_UNAVAILABLE:
        msg = 'Sinal de GPS indisponível no momento.';
        break;
      case err.TIMEOUT:
        msg = 'Tempo limite excedido ao buscar coordenadas GPS.';
        break;
    }

    this.gpsError = msg;
    this.notify();
    console.warn('[GpsTrackerService] Erro de geolocalização:', msg);
  }

  /**
   * Sincronizador Automático (Auto-Sync) com Supabase / SQLite local
   */
  public async sincronizarFila(): Promise<void> {
    if (this.syncInProgress || this.queue.length === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }

    try {
      this.syncInProgress = true;
      this.notify();

      const lote = this.queue.slice(0, 50);
      const loteIds = Array.from(new Set(lote.map(p => p.id)));

      const sucesso = await supabaseApi.salvarLotePosicoes(lote);

      if (sucesso) {
        const idSet = new Set(loteIds);
        this.queue = this.queue.filter(p => !idSet.has(p.id));
        this.salvarFilaLocal();
        await telemetriaQueue.deletarPontosSincronizados(loteIds);
      }
    } catch (err) {
      console.warn('[GpsTrackerService] Falha ao sincronizar lote com Supabase:', err);
    } finally {
      this.syncInProgress = false;
      this.notify();

      if (this.queue.length > 0 && navigator.onLine) {
        setTimeout(() => this.sincronizarFila(), 1000);
      }
    }
  }

  /**
   * Injeta coordenada de teste para validações operacionais
   */
  public injetarPontoTeste(veiculoId: string | number, latDelta = 0.001, lngDelta = 0.001): void {
    const capturadoEmIso = new Date().toISOString();
    const baseLat = this.lastPoint?.latitude || 0;
    const baseLng = this.lastPoint?.longitude || 0;

    let rpm = 1950;
    let tempMotor = 88.0;
    let tensaoBateria = 14.1;

    if (this.fonteDado === 'obd_bluetooth') {
      const obd = obdBluetoothService.getTelemetria();
      if (obd.rpm > 0) rpm = obd.rpm;
      if (obd.temperaturaMotor > 0) tempMotor = obd.temperaturaMotor;
      if (obd.tensaoBateria > 0) tensaoBateria = obd.tensaoBateria;
    }

    const metricas = telemetriaService.calcularMetricas({
      velocidade_kmh: 48,
      rpm,
      temperatura_motor: tempMotor,
      nivel_combustivel_pct: 68,
      tensao_bateria_v: tensaoBateria,
      ignicao: 1
    });

    const ponto: PontoOfflineFila = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `pt-test-${Date.now()}`,
      veiculo_id: veiculoId,
      motorista_id: this.motoristaId,
      motorista_nome: this.motoristaNome,
      device_uuid: this.deviceUuid,
      latitude: baseLat + latDelta,
      longitude: baseLng + lngDelta,
      velocidade: metricas.velocidade,
      rumo: 120,
      precisao: 6,
      ignicao: 1,
      temperatura_motor: metricas.temperatura_motor,
      rpm: metricas.rpm,
      tensao_bateria: metricas.tensao_v,
      nivel_combustivel: metricas.nivel_tanque_pct,
      consumo_lh: metricas.consumo_lh,
      km_l: metricas.km_l,
      capturado_em: capturadoEmIso,
      fonte_dado: this.fonteDado
    };

    this.lastPoint = ponto;
    this.queue.push(ponto);
    this.salvarFilaLocal();

    if (this.onPositionUpdateCallback) {
      this.onPositionUpdateCallback(ponto);
    }

    this.notify();

    if (navigator.onLine) {
      this.sincronizarFila();
    }
  }
}

export const gpsTrackerService = GpsTrackerService.getInstance();
