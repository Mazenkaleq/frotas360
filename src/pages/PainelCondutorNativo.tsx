import React, { useState, useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { Html5Qrcode } from 'html5-qrcode';
import { 
  Camera, 
  X, 
  Smartphone, 
  Car, 
  ShieldCheck, 
  AlertTriangle, 
  Power, 
  MapPin, 
  Gauge, 
  Fuel, 
  Battery, 
  Clock, 
  LogOut, 
  Wifi, 
  WifiOff, 
  Bluetooth, 
  BluetoothOff,
  Download,
  Building2,
  UserCheck,
  Play,
  Check,
  CheckCircle,
  Activity,
  RefreshCw
} from 'lucide-react';
import { supabaseApi } from '../services/supabaseApi';
import { gpsTrackerService, TrackerState, calcularDistanciaMetros } from '../services/gpsTrackerService';
import { obdBluetoothService, ObdTelemetria, normalizarMacBluetooth } from '../services/obdBluetoothService';
import { telemetriaService, calcularHaversineMetros, filtrarPontoValido, encerrarSessaoCompleta, finalizarSessaoVeiculo, iniciarSessaoSupabase, gravarPontoTelemetriaSupabase, gravarLoteTelemetriaSupabase, deduplicarPontosLoteEstrito, escolherPontoMaisCompleto, obterSegundoUtc, getTenantAtivoConsistente, PontoTelemetriaItem } from '../services/telemetriaService';
import { telemetriaQueue } from '../services/telemetriaQueue';
import { sqliteStorage } from '../services/sqliteStorageService';
import { supabase } from '../services/supabaseClient';
import { processarWatchdogIgnicao, resetarWatchdogIgnicao } from '../services/watchdogIgny';
import { useStore } from '../store/useStore';
import { useTheme } from '../context/ThemeContext';
import { Motorista, Veiculo, SessaoViatura, PontoOfflineFila, STATUS_ROTULOS } from '../types';
import { encodePolyline } from '../utils/polyline';
import { SnapToRoadService, Coordenada } from '../services/snapToRoadService';
import { safeSplit } from '../services/routeMatchingService';
import { getFullVersionString } from '../version';
import { ClusterAnalogico } from '../components/telemetria/ClusterAnalogico';
import { audioFeedback } from '../utils/audioFeedback';
import { dbRouter } from '../services/fleetDatabaseRouter';
import { formatarDistanciaDisplay } from '../utils/formatters';
import { executarAutoDetectZeroTouch } from '../services/zeroTouchService';

const CONDUTOR_AUTH_KEY = 'condutor_auth';

export function extrairIdentificadorQrCode(conteudo: string): string {
  if (!conteudo) return '';
  const texto = conteudo.trim();

  // Se for uma URL que contém o parâmetro ?token=
  if (texto.includes('token=')) {
    try {
      const url = new URL(texto.startsWith('http') ? texto : `https://${texto}`);
      const token = url.searchParams.get('token');
      if (token) return token.trim();
    } catch {
      const match = texto.match(/token=([a-zA-Z0-9\-_]+)/);
      if (match && match[1]) return match[1].trim();
    }
  }

  // Se o QR Code vier como JSON
  if (texto.startsWith('{') && texto.endsWith('}')) {
    try {
      const parsed = JSON.parse(texto);
      if (parsed.token_acesso) return String(parsed.token_acesso).trim();
      if (parsed.token) return String(parsed.token).trim();
    } catch {}
  }

  // Se já for diretamente um token de condutor
  if (texto.startsWith('tok-')) {
    return texto;
  }

  // Se for código ou placa de viatura, retorna o texto limpo
  return texto;
}

/**
 * Extrai identificador da viatura (veiculo_id, UUID ou placa) de um QR Code de adesivo da viatura.
 */
export function extrairVeiculoIdQrCode(conteudo: string): string {
  if (!conteudo) return '';
  const texto = conteudo.trim();

  if (/veiculo_id=|veicId=/i.test(texto)) {
    try {
      const url = new URL(texto.startsWith('http') ? texto : `https://${texto}`);
      const idParam = url.searchParams.get('veiculo_id') || url.searchParams.get('veicId');
      if (idParam) return idParam.trim();
    } catch {
      const match = texto.match(/(?:veiculo_id|veicId)=([a-zA-Z0-9\-_]+)/i);
      if (match && match[1]) return match[1].trim();
    }
  }

  // UUID puro ou placa Mercosul / antiga
  const uuidMatch = texto.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuidMatch) return uuidMatch[0];

  return texto.replace(/\s+/g, '').toUpperCase();
}

// Alias de retrocompatibilidade
export const extrairTokenCracha = extrairIdentificadorQrCode;

// Geocodificação reversa real consultando Nominatim / OpenStreetMap
async function obterEnderecoReverso(lat: number, lng: number): Promise<string> {
  if (!lat || !lng || isNaN(lat) || isNaN(lng)) {
    return 'Localização GPS Indefinida';
  }
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9', 'User-Agent': 'Frotas360-PWA/1.0' } }
    );
    if (res.ok) {
      const data = await res.json();
      if (data && data.address) {
        const a = data.address;
        const rua = a.road || a.street || a.pedestrian || a.suburb || '';
        const num = a.house_number ? `, ${a.house_number}` : '';
        const bairro = a.suburb || a.neighbourhood || a.city_district || a.city || '';
        if (rua) return `${rua}${num}${bairro ? ` - ${bairro}` : ''}`;
      }
      if (data && data.display_name) {
        return safeSplit(data.display_name, ',').slice(0, 3).join(',');
      }
    }
  } catch (e) {
    console.warn('[CondutorPWA] Geocodificação reversa indisponível, exibindo coordenadas:', e);
  }
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export const PainelCondutorNativo: React.FC = () => {
  const { tenantAtivo, tenantAtual, departamentos } = useStore();
  const activeTenant = tenantAtivo || tenantAtual;

  // Estado do Condutor
  const [motorista, setMotorista] = useState<Motorista | null>(null);
  const [carregandoAuth, setCarregandoAuth] = useState<boolean>(true);
  const [erroAuth, setErroAuth] = useState<string | null>(null);

  // Instalação PWA Standalone (beforeinstallprompt)
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [modalInstrucoesInstalacao, setModalInstrucoesInstalacao] = useState<boolean>(false);

  const isStandalone = typeof window !== 'undefined' && (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.includes('android-app://')
  );

  // ESTADO OPERACIONAL:
  // null = ESTADO A (Disponível / Aguardando Viatura)
  // Objeto = ESTADO B (Turno Ativo / Em Viagem)
  const [sessaoAtiva, setSessaoAtiva] = useState<SessaoViatura | null>(null);
  const sessaoAtivaRef = useRef<SessaoViatura | null>(null);
  useEffect(() => {
    sessaoAtivaRef.current = sessaoAtiva;
  }, [sessaoAtiva]);
  const [veiculoAtivo, setVeiculoAtivo] = useState<Veiculo | null>(null);
  const veiculoAtivoRef = useRef<Veiculo | null>(null);
  useEffect(() => {
    veiculoAtivoRef.current = veiculoAtivo;
  }, [veiculoAtivo]);
  const [origemTexto, setOrigemTexto] = useState<string>('Obtendo localização...');
  const [duracaoTurno, setDuracaoTurno] = useState<string>('00:00:00');
  const [encerrando, setEncerrando] = useState<boolean>(false);
  const [iniciandoTurno, setIniciandoTurno] = useState<boolean>(false);
  const iniciandoAutonomoRef = useRef<boolean>(false);

  // Câmera / Scanner QR Code
  const [cameraAberta, setCameraAberta] = useState<boolean>(false);
  const [modoScanner, setModoScanner] = useState<'viatura' | 'cracha'>('viatura');
  const [erroScanner, setErroScanner] = useState<string | null>(null);
  const html5QrCodeRef = useRef<Html5Qrcode | null>(null);

  // Fallback de seleção manual em caso de falha de hardware de câmera
  const [selecaoManualAberta, setSelecaoManualAberta] = useState<boolean>(false);
  const [veiculosDisponiveis, setVeiculosDisponiveis] = useState<Veiculo[]>([]);
  const [carregandoViaturas, setCarregandoViaturas] = useState<boolean>(false);
  const [origemViaturas, setOrigemViaturas] = useState<'supabase' | 'sqlite' | 'nenhuma'>('nenhuma');
  const [diagnosticoViaturasErro, setDiagnosticoViaturasErro] = useState<string | null>(null);
  const [macPendenteVinculo, setMacPendenteVinculo] = useState<string | null>(null);
  const ultimoMacModalAbertoRef = useRef<string>('');
  const [modalConfirmarEncerramento, setModalConfirmarEncerramento] = useState<boolean>(false);
  const [modalDiagnosticosAberto, setModalDiagnosticosAberto] = useState<boolean>(false);
  const [listaDiagnosticos, setListaDiagnosticos] = useState<any[]>([]);
  const [carregandoDiagnosticos, setCarregandoDiagnosticos] = useState<boolean>(false);
  const [toastNotificacao, setToastNotificacao] = useState<string | null>(null);
  const [modalAvisoOcupado, setModalAvisoOcupado] = useState<{
    veiculo: Veiculo;
    motoristaNome: string;
    orgao: string;
    horaInicio: string;
  } | null>(null);

  // Telemetria & Rastreamento
  const { parametrizacao } = useTheme();
  const parametrizacaoRef = useRef(parametrizacao);
  useEffect(() => {
    parametrizacaoRef.current = parametrizacao;
  }, [parametrizacao]);
  const modoOperacaoCorridas = parametrizacao?.modo_operacao_corridas || 'hibrido';
  const rawTolerancia = parametrizacao?.tempo_tolerancia_desligado_minutos;
  const tempoLimiteParadaMinutos = (rawTolerancia !== undefined && rawTolerancia !== null && !isNaN(Number(rawTolerancia)))
    ? Number(rawTolerancia)
    : 10;
  const tempoLimiteParadaSegundos = tempoLimiteParadaMinutos * 60;

  const [trackerState, setTrackerState] = useState<TrackerState>(gpsTrackerService.getState());
  const [obdData, setObdData] = useState<ObdTelemetria>(obdBluetoothService.getTelemetria());
  const obdDataRef = useRef<ObdTelemetria>(obdData);
  useEffect(() => {
    obdDataRef.current = obdData;
  }, [obdData]);
  const [velocidade, setVelocidade] = useState<number>(0);
  const velocidadeRef = useRef<number>(velocidade);
  useEffect(() => {
    velocidadeRef.current = velocidade;
  }, [velocidade]);
  const [motorDesligadoUi, setMotorDesligadoUi] = useState<boolean>(false);
  const [distanciaTotal, setDistanciaTotal] = useState<number>(0);
  const distanciaTotalRef = useRef<number>(0);
  const distanciaGpsMetrosRef = useRef<number>(0);
  const distanciaObdMetrosRef = useRef<number>(0);
  const inicioSessaoTimeRef = useRef<number>(0);
  const [tempoParado, setTempoParado] = useState<number>(0);
  const tempoParadoSegundos = tempoParado;
  const [coordenadasTrajeto, setCoordenadasTrajeto] = useState<[number, number][]>([]);

  const watchIdRef = useRef<number | null>(null);
  const ultimaPosicaoGravadaRef = useRef<{ lat: number; lng: number } | null>(null);
  const ultimaPosicaoOdometroRef = useRef<{ lat: number; lng: number } | null>(null);
  const ultimoEnvioTelemetriaTimeRef = useRef<number>(0);
  const ultimaGravacaoHistoricoTimeRef = useRef<number>(0);
  const ultimoHeadingGravadoRef = useRef<number | null>(null);

  // Referência cinemática para cálculo amortecido de velocidade (quando coords.speed oscila)
  const ultimoPontoCalculoVelRef = useRef<{ lat: number; lng: number; time: number } | null>(null);
  const ultimaVelocidadeRef = useRef<number>(0);

  // Acúmulo Real de Telemetria durante a corrida
  const picoTempRef = useRef<number | null>(null);
  const picoRpmRef = useRef<number | null>(null);
  const minTensaoRef = useRef<number | null>(null);
  const amostrasConsumoRef = useRef<number[]>([]);
  const picoVelocidadeRef = useRef<number>(0);
  const litrosConsumidosSessaoRef = useRef<number>(0);
  const ultimoConsumoTimestampRef = useRef<number>(Date.now());
  const ultimaCoordenadaHaversineRef = useRef<{ lat: number; lng: number } | null>(null);

  // Monitoramento autônomo de repouso prolongado, corte de ignição e inatividade (Watchdog Auto-Stop)
  const inicioRepousoRef = useRef<number | null>(null);
  const inicioCorteIgnicaoRef = useRef<number | null>(null);
  const ciclosRpmZeroConsecutivosRef = useRef<number>(0);
  const ciclosSemMotorIgnicaoRef = useRef<number>(0);
  const teveLeituraObdNaSessaoRef = useRef<boolean>(false);
  const inicioInatividadeParadoRef = useRef<number | null>(null);
  const ultimaPosicaoWatchdogRef = useRef<{ lat: number; lng: number } | null>(null);
  const encerrandoRef = useRef<boolean>(false);
  const emParadaTemporariaModoARef = useRef<boolean>(false);
  const descartePrimeiroGpsAposRetornoRef = useRef<boolean>(false);
  // Trava imediata contra pacotes residuais após corte de ignição
  const motorDesligadoCorteRef = useRef<boolean>(false);
  // Cooldown pós-encerramento para bloquear reabertura imediata de corrida
  const ultimoEncerramentoRef = useRef<number>(0);
  // Retenção curta do último RPM válido da ECU para blindar microquedas do Bluetooth/ELM327 offline
  const ultimoRpmValidoRef = useRef<{ rpm: number; time: number }>({ rpm: 0, time: 0 });

  // Fila de buffer em memória para batch insert de alta performance no Supabase (BUILD-220)
  const bufferPontosSupabaseRef = useRef<PontoTelemetriaItem[]>([]);
  const isEnviandoBatchSupabaseRef = useRef<boolean>(false);

  // Deduplica na origem ao enfileirar no buffer em memória pela chave (sessao_id + segundo UTC),
  // mantendo sempre o ponto mais completo (odometro_km != null e distancia_percorrida_m > 0).
  const adicionarPontoBufferDeduplicado = (novoPonto: PontoTelemetriaItem) => {
    const novoSegundoUtc = obterSegundoUtc(novoPonto.capturadoEm);
    const novaSessao = String(novoPonto.sessaoId || '');
    const novoVeic = String(novoPonto.veiculoId || '');

    const idxExistente = bufferPontosSupabaseRef.current.findIndex((p) => {
      const mesmoContexto = novaSessao
        ? String(p.sessaoId || '') === novaSessao
        : String(p.veiculoId || '') === novoVeic;
      return mesmoContexto && obterSegundoUtc(p.capturadoEm) === novoSegundoUtc;
    });

    if (idxExistente >= 0) {
      bufferPontosSupabaseRef.current[idxExistente] = escolherPontoMaisCompleto(
        bufferPontosSupabaseRef.current[idxExistente],
        novoPonto
      );
    } else {
      bufferPontosSupabaseRef.current.push(novoPonto);
    }
  };

  const persistirLoteNaFilaOffline = async (lote: PontoTelemetriaItem[]) => {
    for (const p of lote) {
      const captIso = p.capturadoEm || new Date().toISOString();
      const sessaoIdSeguro = p.sessaoId || sessaoAtivaRef.current?.id || null;
      const tenantIdSeguro = getTenantAtivoConsistente(p.tenantId || sessaoAtivaRef.current?.tenant_id || veiculoAtivoRef.current?.tenant_id);
      const pontoFila: PontoOfflineFila = {
        id: `${p.veiculoId}-${sessaoIdSeguro || 'sem'}-${obterSegundoUtc(captIso)}-${Math.random().toString(36).slice(2, 6)}`,
        veiculo_id: p.veiculoId,
        tenant_id: tenantIdSeguro,
        sessao_id: sessaoIdSeguro,
        device_uuid: gpsTrackerService.getState().deviceUuid || 'app-condutor-apk',
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        velocidade: Number(p.velocidade || 0),
        rumo: Number(p.rumo || 0),
        precisao: Number(p.precisaoGps || 5),
        precisao_gps: Number(p.precisaoGps || 5),
        distancia_percorrida_m: p.distanciaPercorridaM !== undefined ? Number(p.distanciaPercorridaM) : 0,
        odometro_km: p.odometroKm !== undefined && p.odometroKm !== null ? Number(p.odometroKm) : undefined,
        ignicao: p.ignicao ? 1 : 0,
        rpm: p.rpm !== undefined ? Number(p.rpm) : undefined,
        temperatura_motor: p.temperaturaMotor !== undefined && p.temperaturaMotor !== null ? Number(p.temperaturaMotor) : undefined,
        tensao_bateria: p.tensaoBateria !== undefined && p.tensaoBateria !== null ? Number(p.tensaoBateria) : undefined,
        capturado_em: captIso,
        fonte_dado: 'celular',
        sync_status: 'pendente',
        tentativas: 0
      };
      await telemetriaQueue.enfileirarPonto(pontoFila).catch(() => {});
    }
  };

  const descarregarBufferSupabase = async () => {
    if (isEnviandoBatchSupabaseRef.current || bufferPontosSupabaseRef.current.length === 0) return;
    isEnviandoBatchSupabaseRef.current = true;
    // Deduplicação estrita por (sessao_id + segundo UTC) e ordenação cronológica antes de descarregar
    const loteParaEnviar = deduplicarPontosLoteEstrito(bufferPontosSupabaseRef.current);
    bufferPontosSupabaseRef.current = [];
    try {
      const ok = await gravarLoteTelemetriaSupabase(loteParaEnviar);
      if (!ok) {
        // Offline ou falha de rede: persiste na fila durável (SQLite/IndexedDB) sem duplicar envio online
        await persistirLoteNaFilaOffline(loteParaEnviar);
      }
    } catch (err) {
      await persistirLoteNaFilaOffline(loteParaEnviar);
    } finally {
      isEnviandoBatchSupabaseRef.current = false;
    }
  };

  // Notificação Persistente de Foreground / Background Tracking
  const notifPersistenteRef = useRef<any>(null);
  const gerenciarNotificacaoPersistente = async (ativo: boolean, placa?: string) => {
    try {
      await telemetriaService.gerenciarForegroundNotification(ativo, placa);

      if (typeof window === 'undefined') return;
      if (!('Notification' in window)) return;

      if (ativo) {
        if (Notification.permission === 'default') {
          await Notification.requestPermission().catch(() => {});
        }
        if (Notification.permission === 'granted') {
          const tituloNotif = 'Frotas-360: Monitoramento de Frota Ativo';
          const corpoNotif = placa ? `Viatura ${placa} em monitoramento contínuo.` : 'Rastreamento GPS contínuo e telemetria operacional.';
          // Exibe ou atualiza notificação persistente via Service Worker ou Notification API
          if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
            const reg = await navigator.serviceWorker.ready;
            reg.showNotification(tituloNotif, {
              body: corpoNotif,
              icon: '/pwa-192x192.png',
              badge: '/pwa-192x192.png',
              tag: 'frotas360-foreground-tracking',
              renotify: false,
              silent: true
            } as any).catch(() => {});
          } else if (!notifPersistenteRef.current) {
            notifPersistenteRef.current = new Notification(tituloNotif, {
              body: corpoNotif,
              icon: '/pwa-192x192.png',
              tag: 'frotas360-foreground-tracking',
              silent: true
            } as any);
          }
        }
      } else {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          const notifs = await reg.getNotifications({ tag: 'frotas360-foreground-tracking' });
          notifs.forEach(n => n.close());
        }
        if (notifPersistenteRef.current) {
          notifPersistenteRef.current.close();
          notifPersistenteRef.current = null;
        }
      }
    } catch (e) {
      console.warn('[CondutorPWA] Notificação de foreground não exibida:', e);
    }
  };

  // Screen WakeLock para manter a CPU e sensores ativos durante tela apagada ou em suporte
  const wakeLockRef = useRef<any>(null);

  /**
   * Zera imediatamente os indicadores visuais e estados de telemetria no painel/ponteiros
   * quando o motor é desligado ou o corte de ignição é confirmado.
   */
  const zerarIndicadoresTelemetriaUi = () => {
    ultimoRpmValidoRef.current = { rpm: 0, time: 0 };
    ultimaVelocidadeRef.current = 0;
    velocidadeRef.current = 0;
    setVelocidade(0);
    const obdZerado: ObdTelemetria = {
      rpm: 0,
      velocidade: 0,
      temperaturaMotor: 0,
      tensaoBateria: 0.0,
      maf: 0,
      nivelCombustivel: 0,
      distanciaAcumuladaMetros: 0,
      status: 'desconectado',
      conectado: false,
      ignicao: false,
      dispositivoNome: null,
      atualizadoEm: new Date().toISOString()
    };
    obdDataRef.current = obdZerado;
    setObdData(obdZerado);
  };

  /**
   * Executado autonomamente quando o motor é desligado em campo
   */
  const processarEncerramentoAutomaticoTurno = async (
    sessaoId: string,
    contexto?: {
      sessaoSnapshot?: SessaoViatura | null;
      veiculoSnapshot?: Veiculo | null;
      motivoToast?: string;
    }
  ) => {
    if (!sessaoId) return;
    console.log('[FROTAS 360] Motor desligado detectado. Iniciando limpeza e encerramento automático de turno...', sessaoId);

    const sessaoSnapshot = contexto?.sessaoSnapshot || sessaoAtivaRef.current || sessaoAtiva;
    const veiculoSnapshot = contexto?.veiculoSnapshot || veiculoAtivoRef.current || veiculoAtivo;
    const distTotalKmSnapshot = +(distanciaTotalRef.current || distanciaTotal || 0).toFixed(2);
    const distGpsMSnapshot = Math.round(distanciaGpsMetrosRef.current || (distTotalKmSnapshot * 1000));
    const distObdMSnapshot = Math.round(obdBluetoothService.getDistanciaAcumuladaMetros() || distanciaObdMetrosRef.current || 0);
    const distanciasSnapshot = {
      distTotalKm: distTotalKmSnapshot,
      distGpsM: distGpsMSnapshot,
      distObdM: distObdMSnapshot
    };
    const tipoFonte = veiculoSnapshot?.tipo_fonte_rastreamento || 'celular';
    const distFinalMSnapshot = distObdMSnapshot > 0 && (tipoFonte === 'obd_bluetooth' || tipoFonte === 'obd_4g' || tipoFonte === 'hibrido')
      ? distObdMSnapshot
      : distGpsMSnapshot;
    const kmFinalSnapshot = +((Number(veiculoSnapshot?.odometro_km) || 0) + Number((distFinalMSnapshot / 1000).toFixed(2))).toFixed(2);
    const timestampFim = new Date().toISOString();

    try {
      // Registra timestamp de encerramento e trava imediata de corte de ignição
      ultimoEncerramentoRef.current = Date.now();
      motorDesligadoCorteRef.current = true;
      setMotorDesligadoUi(true);
      inicioCorteIgnicaoRef.current = null;
      inicioRepousoRef.current = null;
      emParadaTemporariaModoARef.current = false;
      ciclosRpmZeroConsecutivosRef.current = 0;
      ciclosSemMotorIgnicaoRef.current = 0;

      // 1. Zera imediatamente sessão ativa e todos os indicadores visuais no painel do condutor
      setSessaoAtiva(null);
      sessaoAtivaRef.current = null;
      setVeiculoAtivo(null);
      veiculoAtivoRef.current = null;
      setModalConfirmarEncerramento(false);
      setDistanciaTotal(0);
      distanciaTotalRef.current = 0;
      distanciaGpsMetrosRef.current = 0;
      distanciaObdMetrosRef.current = 0;
      litrosConsumidosSessaoRef.current = 0;
      amostrasConsumoRef.current = [];
      ultimaPosicaoGravadaRef.current = null;
      ultimaPosicaoOdometroRef.current = null;
      ultimoPontoCalculoVelRef.current = null;
      ultimaCoordenadaHaversineRef.current = null;
      inicioSessaoTimeRef.current = 0;
      setVelocidade(0);
      ultimaVelocidadeRef.current = 0;
      velocidadeRef.current = 0;
      setTempoParado(0);
      setDuracaoTurno('00:00:00');
      setCoordenadasTrajeto([]);
      obdBluetoothService.resetOdometria();
      resetarWatchdogIgnicao();
      zerarIndicadoresTelemetriaUi();

      localStorage.removeItem('frotas360_sessao_ativa');
      localStorage.removeItem('frotas360_turno_ativo');
      sessionStorage.removeItem('frotas360_pending_veiculo_id');

      audioFeedback.tocarFimCorrida();
      gerenciarNotificacaoPersistente(false);
      setToastNotificacao(contexto?.motivoToast || 'Motor desligado. Corrida finalizada e distâncias salvas com sucesso.');
      setTimeout(() => setToastNotificacao(null), 4000);

      // 2. Persistência local imediata no SQLite (funciona 100% offline)
      if (sqliteStorage.isAvailable()) {
        try {
          await sqliteStorage.atualizarStatusSessao(sessaoId, 'encerrado');
          await sqliteStorage.encerrarSessaoLocal(sessaoId, timestampFim, kmFinalSnapshot, {
            distancia_gps_m: distGpsMSnapshot,
            distancia_obd_m: distObdMSnapshot,
            distancia_final_m: distFinalMSnapshot
          });
        } catch (sqlErr) {
          console.warn('[SQLite] Erro ao registrar encerramento local:', sqlErr);
        }
      }

      // 3. Consolidação completa (fila FIM_SESSAO + Supabase quando houver rede + parada de sensores/WakeLock)
      if (veiculoSnapshot) {
        await handleEncerrarTurno(
          true,
          false,
          sessaoId,
          veiculoSnapshot,
          sessaoSnapshot,
          distanciasSnapshot
        );
      } else if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
        const { error } = await supabase
          .from('sessoes_viatura')
          .update({
            encerrado_em: timestampFim,
            status_sessao: 'ENCERRADA',
            hodometro_final: kmFinalSnapshot,
            distancia_gps_m: distGpsMSnapshot,
            distancia_obd_m: distObdMSnapshot,
            distancia_final_m: distFinalMSnapshot,
            distancia_total_km: Number((distFinalMSnapshot / 1000).toFixed(2))
          })
          .eq('id', sessaoId);

        if (error) {
          console.warn('[Supabase] Aviso ao atualizar sessoes_viatura:', error);
        } else if (sqliteStorage.isAvailable()) {
          await sqliteStorage.marcarSessaoSincronizada(sessaoId).catch(() => {});
        }
      }

      console.log('[FROTAS 360] Turno encerrado automaticamente e sincronizado com sucesso. Painel limpo.');
    } catch (err) {
      console.error('[FROTAS 360] Erro ao processar encerramento automático:', err);
    } finally {
      encerrandoRef.current = false;
    }
  };

  const processarEncerramentoAutomaticoRef = useRef(processarEncerramentoAutomaticoTurno);
  processarEncerramentoAutomaticoRef.current = processarEncerramentoAutomaticoTurno;

  const solicitarWakeLock = async () => {
    try {
      await telemetriaService.ativarWakeLock({
        veiculoId: veiculoAtivo?.id,
        sessaoId: sessaoAtiva?.id,
        tenantId: veiculoAtivo?.tenant_id || sessaoAtiva?.tenant_id || motorista?.tenant_id,
        odometroBaseKm: Number(veiculoAtivo?.odometro_km) || 0
      });
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
        wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        console.log('[CondutorPWA] Screen WakeLock ativado com sucesso.');
      }
    } catch (e) {
      console.warn('[CondutorPWA] WakeLock bloqueado pelo aparelho:', e);
    }
  };

  const liberarWakeLock = async (encerrarServicoNativo: boolean = false) => {
    await telemetriaService.liberarWakeLock(encerrarServicoNativo);
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
        console.log('[CondutorPWA] Screen WakeLock liberado.');
      } catch (e) {}
    }
  };

  // Descarregamento da Fila Offline do IndexedDB para o Supabase
  const sincronizandoFilaRef = useRef<boolean>(false);
  const descarregarFilaOffline = async () => {
    if (sincronizandoFilaRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    try {
      sincronizandoFilaRef.current = true;

      // 0. Drena pontos capturados nativamente pelo Foreground Service Android (quando em segundo plano / tela bloqueada)
      if (typeof window !== 'undefined' && (window as any).NativeForegroundService?.drainNativeLocations && sessaoAtiva && veiculoAtivo) {
        try {
          const pontosNativosStr = (window as any).NativeForegroundService.drainNativeLocations();
          if (pontosNativosStr) {
            const pontosNativos = typeof pontosNativosStr === 'string' ? JSON.parse(pontosNativosStr) : pontosNativosStr;
            if (Array.isArray(pontosNativos) && pontosNativos.length > 0) {
              const odoBase = Number(veiculoAtivo.odometro_km) || 0;
              let distAcumulada = distanciaTotalRef.current;
              let ultLat = ultimaPosicaoOdometroRef.current?.lat;
              let ultLng = ultimaPosicaoOdometroRef.current?.lng;

              pontosNativos.forEach((p: any) => {
                // Se o ponto nativo já calculou e trouxe odômetro nativo consistente
                if (typeof p.odometro_km === 'number' && p.odometro_km >= odoBase) {
                  const distNativa = +(p.odometro_km - odoBase).toFixed(2);
                  if (distNativa > distAcumulada) {
                    distAcumulada = distNativa;
                  }
                } else if (ultLat !== undefined && ultLng !== undefined && p.lat && p.lng) {
                  let deltaM = calcularHaversineMetros(ultLat, ultLng, p.lat, p.lng);
                  if (deltaM < 2.0 && (!p.speed || p.speed <= 0.5)) {
                    deltaM = 0;
                  } else {
                    distAcumulada += deltaM / 1000;
                  }
                }
                if (typeof p.rpm === 'number' && p.rpm > 0) {
                  if (picoRpmRef.current === null || p.rpm > picoRpmRef.current) picoRpmRef.current = Math.round(p.rpm);
                }
                if (typeof p.temperatura_motor === 'number' && p.temperatura_motor > 0) {
                  if (picoTempRef.current === null || p.temperatura_motor > picoTempRef.current) picoTempRef.current = Math.round(p.temperatura_motor);
                }
                if (typeof p.tensao_bateria === 'number' && p.tensao_bateria > 0) {
                  if (minTensaoRef.current === null || p.tensao_bateria < minTensaoRef.current) minTensaoRef.current = Number(p.tensao_bateria.toFixed(1));
                }
                if (p.lat && p.lng) {
                  ultLat = p.lat;
                  ultLng = p.lng;
                }
              });

              distanciaTotalRef.current = +distAcumulada.toFixed(2);
              setDistanciaTotal(+distAcumulada.toFixed(2));
              if (ultLat !== undefined && ultLng !== undefined) {
                ultimaPosicaoOdometroRef.current = { lat: ultLat, lng: ultLng };
              }

              // Os pontos já foram gravados no SQLite nativo e despachados pelo TrackingForegroundService.
              // Atualiza coordenadas do traçado na tela sem duplicar lote no Supabase
              const novasCoords: [number, number][] = pontosNativos.filter((p: any) => p.lat && p.lng).map((p: any) => [p.lat, p.lng]);
              if (novasCoords.length > 0) {
                setCoordenadasTrajeto(prev => [...prev, ...novasCoords]);
              }
              console.log(`[ForegroundService] ${pontosNativos.length} pontos nativos drenados com odômetro atualizado sem duplicidade.`);
            }
          }
        } catch (eNative) {
          console.warn('[ForegroundService] Falha ao drenar pontos nativos:', eNative);
        }
      }

      // Delega a drenagem da fila offline exclusivamente ao singleton telemetriaQueue (com trava única anti-concorrência)
      await telemetriaQueue.descarregarParaSupabase();
    } catch (err) {
      let pendentesTotal = 0;
      try {
        if (sqliteStorage.isAvailable()) {
          pendentesTotal = await sqliteStorage.contarPontosPendentes();
        }
      } catch {}
      console.warn(`[Frotas360_Sync] Offline - pontos retidos na fila local | pendentes=${pendentesTotal}`);
    } finally {
      sincronizandoFilaRef.current = false;
    }
  };

  const carregarRelogioDiagnostico = async () => {
    try {
      setCarregandoDiagnosticos(true);
      const registros = await sqliteStorage.obterUltimosDiagnosticos(60);
      setListaDiagnosticos(registros || []);
    } catch (e) {
      console.warn('[Diagnostico] Erro ao carregar logs:', e);
      setListaDiagnosticos([]);
    } finally {
      setCarregandoDiagnosticos(false);
    }
  };

  // 1. Escuta do evento nativo beforeinstallprompt
  useEffect(() => {
    const handleBeforeInstall = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  // 2. Subscrição a GPS e OBD2 Bluetooth
  useEffect(() => {
    const unsubGps = gpsTrackerService.subscribe((state) => {
      setTrackerState(state);
      if (state.lastPoint && typeof state.lastPoint.velocidade === 'number') {
        const vel = state.lastPoint.velocidade >= 3.5 ? state.lastPoint.velocidade : 0;
        setVelocidade(vel);
        if (vel >= 3.5 && vel <= 160 && vel > picoVelocidadeRef.current) {
          picoVelocidadeRef.current = vel;
        }
      }
      if (state.lastPoint?.km_l && state.lastPoint.km_l > 0) {
        amostrasConsumoRef.current.push(state.lastPoint.km_l);
      }
      if (state.lastPoint?.temperatura_motor && state.lastPoint.temperatura_motor > 0) {
        const t = state.lastPoint.temperatura_motor;
        if (picoTempRef.current === null || t > picoTempRef.current) {
          picoTempRef.current = t;
        }
      }
      if (state.lastPoint?.rpm && state.lastPoint.rpm > 0) {
        const r = state.lastPoint.rpm;
        if (picoRpmRef.current === null || r > picoRpmRef.current) {
          picoRpmRef.current = r;
        }
      }
    });
    const unsubObd = obdBluetoothService.subscribe((telemetria) => {
      if (telemetria.status === 'conectado_bluetooth' || telemetria.conectado || telemetria.rpm > 0) {
        teveLeituraObdNaSessaoRef.current = true;
      }

      // Se motor voltou a girar de verdade (>= 300 RPM) ou veículo está em movimento (>= 1.5 km/h),
      // libera a trava de corte de ignição e retoma exibição normal dos ponteiros.
      const motorReligouReal = telemetria.rpm >= 300 || telemetria.velocidade >= 1.5;
      if (motorReligouReal && motorDesligadoCorteRef.current) {
        motorDesligadoCorteRef.current = false;
        setMotorDesligadoUi(false);
        inicioCorteIgnicaoRef.current = null;
        ciclosSemMotorIgnicaoRef.current = 0;
      }

      // Helper resiliente de ponte OBD2 -> Serviço Nativo Android (completo com fallback legado)
      const repassarObdPonteNativa = (dadosObd: {
        rpm: number;
        ignicao: boolean;
        temperaturaMotor?: number;
        tensaoBateria?: number;
        velocidade?: number;
        maf?: number;
        nivelCombustivel?: number;
      }) => {
        if (typeof window === 'undefined') return;
        const bridge = (window as any).NativeForegroundService;
        if (!bridge) return;
        try {
          const rpmInt = Math.max(0, Math.round(dadosObd.rpm || 0));
          const ignBool = Boolean(dadosObd.ignicao);
          if (typeof bridge.updateObdTelemetryFull === 'function') {
            bridge.updateObdTelemetryFull(
              rpmInt,
              ignBool,
              Number(dadosObd.temperaturaMotor || 0),
              Number(dadosObd.tensaoBateria || 0),
              Number(dadosObd.velocidade || 0),
              Number(dadosObd.maf || 0),
              Number(dadosObd.nivelCombustivel || 0)
            );
          } else if (typeof bridge.updateObdTelemetry === 'function') {
            bridge.updateObdTelemetry(rpmInt, ignBool);
          }
        } catch {
          // Ponte tolerante a falhas
        }
      };

      // Enquanto o corte de ignição estiver ativo e o motor continuar parado (rpm === 0, vel < 1.5),
      // impede que pacotes residuais da ECU/ELM327 reescrevam temperatura/tensão antigas na UI.
      if (motorDesligadoCorteRef.current && !motorReligouReal) {
        const obdDesligado: ObdTelemetria = {
          ...telemetria,
          rpm: 0,
          velocidade: 0,
          temperaturaMotor: 0,
          tensaoBateria: 0.0,
          ignicao: false
        };
        obdDataRef.current = obdDesligado;
        setObdData(obdDesligado);
        ultimaVelocidadeRef.current = 0;
        velocidadeRef.current = 0;
        setVelocidade(0);
        repassarObdPonteNativa({ rpm: 0, ignicao: false, temperaturaMotor: 0, tensaoBateria: 0, velocidade: 0, maf: 0, nivelCombustivel: 0 });
        return;
      }

      // Se a ECU sinalizou explicitamente ignição desligada com RPM 0 e velocidade 0,
      // limpa de imediato cache de RPM/velocidade para não travar ponteiros em valores antigos.
      if (telemetria.ignicao === false && telemetria.rpm <= 0 && telemetria.velocidade < 1.5) {
        ultimoRpmValidoRef.current = { rpm: 0, time: 0 };
        ultimaVelocidadeRef.current = 0;
        velocidadeRef.current = 0;
        setVelocidade(0);
        const obdDesligadoExplicito: ObdTelemetria = {
          ...telemetria,
          rpm: 0,
          velocidade: 0,
          temperaturaMotor: 0,
          tensaoBateria: 0.0,
          ignicao: false
        };
        obdDataRef.current = obdDesligadoExplicito;
        setObdData(obdDesligadoExplicito);
        repassarObdPonteNativa({ rpm: 0, ignicao: false, temperaturaMotor: 0, tensaoBateria: 0, velocidade: 0, maf: 0, nivelCombustivel: 0 });
      } else {
        obdDataRef.current = telemetria;
        setObdData(telemetria);
        repassarObdPonteNativa({
          rpm: telemetria.rpm || 0,
          ignicao: Boolean(telemetria.ignicao),
          temperaturaMotor: telemetria.temperaturaMotor || 0,
          tensaoBateria: telemetria.tensaoBateria || 0,
          velocidade: telemetria.velocidade || 0,
          maf: telemetria.maf || 0,
          nivelCombustivel: telemetria.nivelCombustivel || 0
        });
      }

      if (telemetria.velocidade > 0) {
        ultimaVelocidadeRef.current = Math.round(telemetria.velocidade);
        velocidadeRef.current = Math.round(telemetria.velocidade);
        setVelocidade(Math.round(telemetria.velocidade));
        if (telemetria.velocidade > picoVelocidadeRef.current) {
          picoVelocidadeRef.current = telemetria.velocidade;
        }
      } else if (telemetria.velocidade === 0 && telemetria.rpm === 0) {
        ultimaVelocidadeRef.current = 0;
        velocidadeRef.current = 0;
        setVelocidade(0);
      }
      if (telemetria.temperaturaMotor > 0) {
        const t = telemetria.temperaturaMotor;
        if (picoTempRef.current === null || t > picoTempRef.current) {
          picoTempRef.current = t;
        }
      }
      if (telemetria.rpm > 0) {
        const r = telemetria.rpm;
        ultimoRpmValidoRef.current = { rpm: r, time: Date.now() };
        if (picoRpmRef.current === null || r > picoRpmRef.current) {
          picoRpmRef.current = r;
        }
      }
      if (telemetria.tensaoBateria > 0) {
        const v = telemetria.tensaoBateria;
        if (minTensaoRef.current === null || v < minTensaoRef.current) {
          minTensaoRef.current = v;
        }
      }
      if (telemetria.velocidade > 5 && telemetria.maf > 0) {
        // Cálculo estequiométrico aproximado de consumo instantâneo km/l = (14.7 * 710 * V) / (3600 * MAF)
        const kmL = Math.max(1, Math.min(35, (14.7 * 710 * telemetria.velocidade) / (3600 * telemetria.maf)));
        amostrasConsumoRef.current.push(kmL);
      }
    });

    // Retry loop OBD2 iniciado de forma segura após o carregamento inicial (guardado por permissão Bluetooth)
    return () => {
      unsubGps();
      unsubObd();
      try {
        // Não interrompe o retry loop durante corrida ativa caso ocorra troca de aba ou ciclo efêmero de UI
        if (typeof localStorage === 'undefined' || !localStorage.getItem('frotas360_sessao_ativa')) {
          obdBluetoothService.pararRetryLoopAutonomo();
        }
      } catch {}
    };
  }, []);

  // 3. Autenticação Direta sem Atrito (via ?token=... ou localStorage 'condutor_auth')
  useEffect(() => {
    const inicializarCondutor = async () => {
      try {
        setCarregandoAuth(true);
        setErroAuth(null);

        // Garante inicialização segura do SQLite nativo antes de qualquer consulta offline
        try {
          await sqliteStorage.init();
        } catch (sqlBootErr) {
          console.warn('[CondutorPWA] Aviso ao aquecer SQLite no boot:', sqlBootErr);
        }

        const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
        const urlToken = params.get('token');
        const urlVeiculoId = params.get('veiculo_id') || params.get('veicId');

        if (urlVeiculoId) {
          try {
            sessionStorage.setItem('frotas360_pending_veiculo_id', urlVeiculoId);
          } catch {}
        }

        let motAuth: Motorista | null = null;
        let cachedMotAuth: Motorista | null = null;
        try {
          const storedRaw = localStorage.getItem(CONDUTOR_AUTH_KEY) || localStorage.getItem('frotas360_driver_session');
          if (storedRaw) {
            cachedMotAuth = JSON.parse(storedRaw);
          }
        } catch {}

        // Recupera token da URL ou do storage
        let tokenAtivo: string | null = urlToken;
        if (!tokenAtivo) {
          try {
            tokenAtivo = typeof localStorage !== 'undefined' ? localStorage.getItem('frotas360_condutor_token') : null;
          } catch {
            tokenAtivo = null;
          }
        }

        if (tokenAtivo) {
          // Salva no storage persistente do APK/PWA
          try {
            localStorage.setItem('frotas360_condutor_token', tokenAtivo);
          } catch {}

          // Consulta ao Supabase com proteção total contra queda de rede / offline na abertura
          let falhaRedeAuth = false;
          try {
            motAuth = await Promise.race<Motorista | null>([
              supabaseApi.buscarMotoristaPorToken(tokenAtivo),
              new Promise<Motorista | null>((_, reject) =>
                setTimeout(() => reject(new Error('Timeout na validação do condutor')), 8000)
              )
            ]);
          } catch (errAuthNet) {
            falhaRedeAuth = true;
            console.warn('[CondutorPWA] Rede/Supabase indisponível ao validar token (usando cache local se existir):', errAuthNet);
          }

          if (motAuth) {
            try {
              localStorage.setItem(CONDUTOR_AUTH_KEY, JSON.stringify(motAuth));
            } catch {}
            if (urlToken && typeof window !== 'undefined') {
              try {
                window.history.replaceState({}, document.title, window.location.pathname);
              } catch {}
            }
          } else if (falhaRedeAuth && cachedMotAuth) {
            // Modo offline / rede instável na abertura: preserva condutor autenticado localmente sem derrubar o app
            motAuth = cachedMotAuth;
          } else if (!falhaRedeAuth) {
            // Se o token salvo for realmente inválido ou revogado (com resposta válida), remove do storage
            try {
              localStorage.removeItem('frotas360_condutor_token');
            } catch {}
            setErroAuth(`Token "${tokenAtivo}" não foi localizado no Supabase ou condutor inativo.`);
          } else {
            setErroAuth('Sem conexão com o Supabase no momento. Conecte à internet ou escaneie o crachá novamente.');
          }
        } else if (cachedMotAuth) {
          motAuth = cachedMotAuth;
          try {
            if (motAuth?.token_acesso) {
              localStorage.setItem('frotas360_condutor_token', motAuth.token_acesso);
            }
          } catch {}
        }

        if (motAuth) {
          setMotorista(motAuth);
          // Sincroniza imediatamente o tenant/prefeitura do condutor autenticado no storage local
          if (motAuth.tenant_id) {
            try {
              localStorage.setItem('frotas360_condutor_tenant_id', String(motAuth.tenant_id));
              localStorage.setItem('frotas360_tenant_ativo_id', String(motAuth.tenant_id));
            } catch {}
          }

          // Verifica se já possui sessão de viatura ativa (online no Supabase ou fallback offline via SQLite local)
          let sessao: SessaoViatura | null = null;
          try {
            sessao = await supabaseApi.getSessaoAtivaMotorista(motAuth.id);
          } catch (errSessOnline) {
            console.warn('[CondutorPWA] Falha ao consultar sessão ativa online (modo offline/rede instável):', errSessOnline);
          }

          if ((!sessao || sessao.status !== 'ativo') && sqliteStorage.isAvailable()) {
            try {
              const sessLocal = await sqliteStorage.obterSessaoAtivaLocal();
              if (sessLocal?.id && (!sessLocal.motorista_id || String(sessLocal.motorista_id) === String(motAuth.id))) {
                const tenantLocalConsistente = getTenantAtivoConsistente(sessLocal.tenant_id || motAuth.tenant_id || activeTenant?.id);
                sessao = {
                  id: String(sessLocal.id),
                  tenant_id: tenantLocalConsistente,
                  veiculo_id: sessLocal.veiculo_id,
                  motorista_id: sessLocal.motorista_id || motAuth.id,
                  iniciado_em: sessLocal.iniciada_em || new Date().toISOString(),
                  status: 'ativo',
                  origem_nome: 'Sessão Offline Ativa',
                  km_inicial: Number(sessLocal.odometro_inicial || 0),
                  device_uuid: gpsTrackerService.getState().deviceUuid || 'app-apk-nativo',
                  criado_em: sessLocal.iniciada_em || new Date().toISOString()
                };
                console.info('[CondutorPWA] Sessão ativa hidratada do SQLite local (modo offline):', sessao.id);
              }
            } catch (errSessLocal) {
              console.warn('[CondutorPWA] Falha ao recuperar sessão ativa do SQLite:', errSessLocal);
            }
          }

          if (sessao && sessao.status === 'ativo') {
            const tenantSessaoConsistente = getTenantAtivoConsistente(sessao.tenant_id || motAuth.tenant_id || activeTenant?.id);
            sessao = { ...sessao, tenant_id: tenantSessaoConsistente };
            setSessaoAtiva(sessao);
            sessaoAtivaRef.current = sessao;
            setOrigemTexto(sessao.origem_nome || 'Origem Registrada');

            let veics: Veiculo[] = [];
            try {
              veics = await supabaseApi.getVeiculos(undefined, tenantSessaoConsistente);
            } catch {}

            let v = veics.find(ve => String(ve.id) === String(sessao!.veiculo_id));
            if (!v && sessao.veiculo_id) {
              // Fallback offline mínimo para manter rastreamento e sessao_id vinculados mesmo sem rede na abertura
              v = {
                id: sessao.veiculo_id,
                tenant_id: tenantSessaoConsistente,
                placa: 'VIATURA',
                modelo: 'Modo Offline',
                odometro_km: Number(sessao.km_inicial || 0),
                tipo_fonte_rastreamento: 'obd_bluetooth',
                status_operacional: 'em_transito'
              } as Veiculo;
            }
            if (v) {
              setVeiculoAtivo(v);
              veiculoAtivoRef.current = v;
              // Garante que o trackerService receba a sessao_id e tenant_id ativos se o motorista recarregar o app (online ou offline)
              gpsTrackerService.startTracking(v.id, {
                motoristaId: motAuth.id,
                motoristaNome: motAuth.nome,
                sessaoId: sessao.id,
                tenantId: tenantSessaoConsistente,
                tipoFonte: v.tipo_fonte_rastreamento === 'obd_bluetooth' ? 'obd_bluetooth' : 'celular',
                nomeBluetooth: v.nome_bluetooth || 'OBDII',
                velocidadeMinima: v.velocidade_minima_rastreio || 2.0,
                desativarPersistenciaHistorico: true
              }).catch(() => {});
            }
          }

          // Pré-carrega veículos do tenant (Supabase online + fallback garantido no SQLite local veiculos_cache)
          const tenantAlvo = motAuth.tenant_id || activeTenant?.id || getTenantAtivoConsistente();
          const todosVeics = await carregarViaturasDoCondutor(motAuth, tenantAlvo);

          // ZERO-TOUCH NATIVO: Se não há sessão ativa, executa varredura de proximidade OBD2 (priorizando MAC exato)
          const btBridge = typeof window !== 'undefined' ? (window as any).NativeForegroundService : null;
          const btPermitido = !btBridge || typeof btBridge.hasBluetoothPermissions !== 'function' || Boolean(btBridge.hasBluetoothPermissions());
          if ((!sessao || sessao.status !== 'ativo') && btPermitido) {
            console.log('[Zero-Touch] Executando varredura autônoma de viatura OBD2 pareada (MAC/Bluetooth)...');
            executarAutoDetectZeroTouch(String(motAuth.id), todosVeics)
              .then(async (match) => {
                if (!match) return;
                const macMatchNorm = normalizarMacBluetooth(match.macAddress);
                let viatAuto =
                  (match.veiculoId
                    ? (todosVeics || []).find((v: Veiculo) => String(v.id) === String(match.veiculoId))
                    : undefined) ||
                  (macMatchNorm
                    ? (todosVeics || []).find(
                        (v: Veiculo) =>
                          normalizarMacBluetooth(
                            v.obd_mac_bluetooth ||
                              v.bluetooth_mac_dispositivo ||
                              v.dispositivo?.mac_bluetooth ||
                              v.dispositivo?.identificador_hardware
                          ) === macMatchNorm
                      )
                    : undefined) ||
                  (match.placa
                    ? (todosVeics || []).find((v: Veiculo) => v.placa.toUpperCase() === match.placa.toUpperCase())
                    : undefined);

                if (!viatAuto && macMatchNorm) {
                  viatAuto = (await supabaseApi.buscarVeiculoPorMac(macMatchNorm, tenantAlvo).catch(() => null)) || undefined;
                }

                if (viatAuto) {
                  console.log(`[Zero-Touch] Viatura ${viatAuto.placa} reconhecida automaticamente via ${match.matchPorMac ? `MAC ${macMatchNorm}` : 'Bluetooth'}!`);
                  try { audioFeedback.tocarInicioCorrida(); } catch {}
                  assumirViaturaOperacional(viatAuto).catch((err) => {
                    console.error('[Zero-Touch] Erro ao assumir viatura autônoma:', err);
                  });
                }
              })
              .catch((err) => {
                console.warn('[Zero-Touch] Varredura inicial sem match:', err);
              });
          }

          // Se o motorista escaneou a viatura diretamente pela câmera do celular (URL com ?veiculo_id=...)
          let pendingVeicId = urlVeiculoId;
          if (!pendingVeicId) {
            try {
              pendingVeicId = sessionStorage.getItem('frotas360_pending_veiculo_id');
            } catch {}
          }
          if (pendingVeicId && (!sessao || sessao.status !== 'ativo')) {
            try {
              sessionStorage.removeItem('frotas360_pending_veiculo_id');
            } catch {}
            const targetVeic = (todosVeics || []).find(v => String(v.id) === String(pendingVeicId));
            if (targetVeic) {
              setTimeout(() => {
                assumirViaturaOperacional(targetVeic).catch((err) => {
                  console.warn('[CondutorPWA] Falha ao assumir viatura pendente:', err);
                });
              }, 400);
            }
          }
        }
      } catch (err: any) {
        console.error('[CondutorPWA] Erro na autenticação inicial (capturado com segurança):', err);
        setErroAuth('Falha transitória ao validar acesso no Supabase. Você pode tentar novamente.');
      } finally {
        setCarregandoAuth(false);
      }
    };

    try {
      audioFeedback.init();
    } catch (e) {
      console.warn('[CondutorPWA] Aviso ao inicializar áudio:', e);
    }
    inicializarCondutor().catch((err) => {
      console.warn('[CondutorPWA] Falha capturada em inicializarCondutor:', err);
      setCarregandoAuth(false);
    });
    descarregarFilaOffline().catch((err) => {
      console.warn('[CondutorPWA] Falha não-fatal ao drenar fila offline no boot:', err);
    });

    // IMPORTANTE: NÃO disparar ativarWakeLock / ForegroundService / otimização de bateria na abertura fria
    // antes das permissões concedidas e antes de iniciar um turno ativo (evita fechamento no Android 14-16).
    // O serviço nativo é ativado exclusivamente ao iniciar ou retomar uma sessão ativa (solicitarWakeLock).

    // Ativa loop de autoconexão por proximidade com OBD2 Bluetooth ao carregar o PWA/APK
    setTimeout(() => {
      try {
        obdBluetoothService.iniciarRetryLoopAutonomo();
      } catch (e) {
        console.warn('[CondutorPWA] Aviso ao iniciar retry loop OBD2:', e);
      }
    }, 1200);

    // No ambiente web/PWA (não nativo), verifica versão para atualização silenciosa
    if (typeof Capacitor !== 'undefined' && !Capacitor.isNativePlatform()) {
      fetch('https://frotas360.vercel.app/version.json?nocache=' + Date.now())
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          if (data && data.build) {
            const buildAtual = localStorage.getItem('frotas360_app_build');
            if (buildAtual !== data.build) {
              localStorage.setItem('frotas360_app_build', data.build);
              if (!(sessaoAtiva && ultimaVelocidadeRef.current >= 2)) {
                window.location.href = window.location.origin + window.location.pathname + '?v=' + data.build;
              }
            }
          }
        })
        .catch(() => {});
    }
  }, []);

  // 3.3b Carrega catálogo de viaturas do condutor (Supabase online -> fallback imediato SQLite veiculos_cache)
  // Filtra pelo tenant_id / prefeitura_id do condutor SEM bloquear viaturas da mesma prefeitura por secretaria_id
  const carregarViaturasDoCondutor = async (
    motAlvo?: Motorista | null,
    tenantExplicit?: string | number
  ): Promise<Veiculo[]> => {
    const tid = String(
      tenantExplicit ||
        motAlvo?.tenant_id ||
        (motAlvo as any)?.prefeitura_id ||
        motorista?.tenant_id ||
        (motorista as any)?.prefeitura_id ||
        activeTenant?.id ||
        getTenantAtivoConsistente() ||
        ''
    ).trim();

    if (tid) {
      try {
        localStorage.setItem('frotas360_condutor_tenant_id', tid);
        localStorage.setItem('frotas360_tenant_ativo_id', tid);
      } catch {}
    }

    setCarregandoViaturas(true);
    setDiagnosticoViaturasErro(null);
    try {
      let lista: Veiculo[] = [];
      let origemDetectada: 'supabase' | 'sqlite' | 'nenhuma' = 'nenhuma';
      let erroOnlineMsg: string | null = null;

      if (tid) {
        try {
          // Passa departamentoId = null e bloqueioEstritoSecretaria = false para listar todas as viaturas da prefeitura/tenant
          const online = await Promise.race<Veiculo[]>([
            supabaseApi.getVeiculos(null, tid, false),
            new Promise<Veiculo[]>((_, reject) =>
              setTimeout(() => reject(new Error('Timeout (7s) ao consultar Supabase')), 7000)
            )
          ]);
          if (Array.isArray(online) && online.length > 0) {
            lista = online;
            origemDetectada = 'supabase';
          }
        } catch (errOnline: any) {
          erroOnlineMsg = errOnline?.message || 'Falha de conexão com o Supabase';
          console.warn('[CondutorPWA] Falha ao carregar viaturas online (usando cache SQLite local):', errOnline);
        }
      } else {
        erroOnlineMsg = 'Condutor sem tenant_id/prefeitura_id vinculado.';
      }

      // Fallback offline-first imediato no SQLite nativo (veiculos_cache) filtrado pelo tenant do condutor
      if (!lista || lista.length === 0) {
        try {
          await sqliteStorage.init().catch(() => false);
          if (sqliteStorage.isAvailable()) {
            const cacheTenant = tid ? await sqliteStorage.obterVeiculosCache(tid) : [];
            if (cacheTenant.length > 0) {
              lista = cacheTenant;
              origemDetectada = 'sqlite';
            }
          }
        } catch (errSql) {
          console.warn('[CondutorPWA] Aviso ao ler viaturas do SQLite local:', errSql);
        }
      }

      const listaLimpa = Array.isArray(lista) ? lista : [];
      setVeiculosDisponiveis(listaLimpa);
      setOrigemViaturas(origemDetectada);
      setDiagnosticoViaturasErro(listaLimpa.length === 0 ? erroOnlineMsg : null);

      obdBluetoothService.setMacsConhecidos(
        listaLimpa.map((v: Veiculo) =>
          v.obd_mac_bluetooth || v.bluetooth_mac_dispositivo || v.dispositivo?.mac_bluetooth || v.dispositivo?.identificador_hardware
        )
      );
      if (listaLimpa.length > 0 && origemDetectada === 'supabase') {
        sqliteStorage.salvarVeiculosCache(listaLimpa).catch(() => {});
      }
      return listaLimpa;
    } finally {
      setCarregandoViaturas(false);
    }
  };

  // Sempre recarrega o catálogo de viaturas da prefeitura/tenant correta ao autenticar ou trocar de motorista
  useEffect(() => {
    if (!motorista?.id) return;
    carregarViaturasDoCondutor(motorista, motorista.tenant_id).catch(() => {});
  }, [motorista?.id, motorista?.tenant_id]);

  // Vincula automaticamente o MAC do adaptador OBD2 conectado à viatura ativa caso ainda não esteja salvo
  const vincularMacConectadoNaViatura = async (veiculoAlvo: Veiculo, macInformado?: string | null) => {
    const macNorm = normalizarMacBluetooth(
      macInformado || obdBluetoothService.getConnectedMac() || obdData.dispositivoMac
    );
    if (!veiculoAlvo?.id || !macNorm) return;

    const macAtual = normalizarMacBluetooth(
      veiculoAlvo.obd_mac_bluetooth ||
        veiculoAlvo.bluetooth_mac_dispositivo ||
        veiculoAlvo.dispositivo?.mac_bluetooth ||
        veiculoAlvo.dispositivo?.identificador_hardware
    );
    if (macAtual === macNorm) return;

    console.log(`[OBD2 MAC Auto-Bind] Vinculando MAC ${macNorm} à viatura ${veiculoAlvo.placa}...`);
    await supabaseApi.vincularMacObdVeiculo(veiculoAlvo, macNorm).catch(() => false);

    setVeiculoAtivo(prev =>
      prev && String(prev.id) === String(veiculoAlvo.id)
        ? { ...prev, obd_mac_bluetooth: macNorm, bluetooth_mac_dispositivo: macNorm }
        : prev
    );
    if (veiculoAtivoRef.current && String(veiculoAtivoRef.current.id) === String(veiculoAlvo.id)) {
      veiculoAtivoRef.current = {
        ...veiculoAtivoRef.current,
        obd_mac_bluetooth: macNorm,
        bluetooth_mac_dispositivo: macNorm
      };
    }
    setVeiculosDisponiveis(prev => {
      const atualizada = prev.map(v =>
        String(v.id) === String(veiculoAlvo.id)
          ? { ...v, obd_mac_bluetooth: macNorm, bluetooth_mac_dispositivo: macNorm }
          : v
      );
      obdBluetoothService.setMacsConhecidos(
        atualizada.map(v => v.obd_mac_bluetooth || v.bluetooth_mac_dispositivo || v.dispositivo?.mac_bluetooth)
      );
      return atualizada;
    });
  };

  // Se o OBD2 conectar durante um turno já aberto, vincula o MAC automaticamente à viatura ativa se ainda não salvo
  useEffect(() => {
    if (!sessaoAtiva || !veiculoAtivo) return;
    const obdConectado = obdBluetoothService.isConnectedDevice() || Boolean(obdData.conectado);
    const macConectado = normalizarMacBluetooth(obdData.dispositivoMac || obdBluetoothService.getConnectedMac());
    if (!obdConectado || !macConectado) return;
    vincularMacConectadoNaViatura(veiculoAtivo, macConectado).catch(() => {});
  }, [sessaoAtiva?.id, veiculoAtivo?.id, obdData.conectado, obdData.dispositivoMac]);

  // 3.4 Mantém lista de MACs cadastrados sincronizada com o serviço OBD2 e carrega viatura automaticamente ao conectar no MAC vinculado
  useEffect(() => {
    if (!veiculosDisponiveis || veiculosDisponiveis.length === 0) return;
    obdBluetoothService.setMacsConhecidos(
      veiculosDisponiveis.map((v: Veiculo) =>
        v.obd_mac_bluetooth || v.bluetooth_mac_dispositivo || v.dispositivo?.mac_bluetooth || v.dispositivo?.identificador_hardware
      )
    );
  }, [veiculosDisponiveis]);

  useEffect(() => {
    if (sessaoAtiva || iniciandoTurno || iniciandoAutonomoRef.current) return;
    if (!motorista) return;

    const obdConectado = obdBluetoothService.isConnectedDevice() || Boolean(obdData.conectado);
    const macConectado = normalizarMacBluetooth(obdData.dispositivoMac || obdBluetoothService.getConnectedMac());
    if (!obdConectado || !macConectado) {
      if (!obdConectado) {
        setMacPendenteVinculo(null);
        ultimoMacModalAbertoRef.current = '';
      }
      return;
    }

    // Respeita janela de cooldown de 20s após encerramento recente para evitar reabertura imediata
    if (Date.now() - ultimoEncerramentoRef.current < 20000) return;

    let cancelado = false;
    (async () => {
      try {
        const tenantAlvo = motorista.tenant_id || activeTenant?.id || getTenantAtivoConsistente();
        let viaturaPorMac: Veiculo | null =
          (veiculosDisponiveis || []).find(
            (v: Veiculo) =>
              normalizarMacBluetooth(
                v.obd_mac_bluetooth ||
                  v.bluetooth_mac_dispositivo ||
                  v.dispositivo?.mac_bluetooth ||
                  v.dispositivo?.identificador_hardware
              ) === macConectado
          ) || null;

        // 1. Consulta offline-first no SQLite (veiculos_cache)
        if (!viaturaPorMac) {
          await sqliteStorage.init().catch(() => false);
          if (sqliteStorage.isAvailable()) {
            viaturaPorMac = await sqliteStorage.buscarVeiculoPorMacCache(macConectado, tenantAlvo);
          }
        }
        // 2. Consulta online no Supabase (dispositivos_rastreador / veiculos)
        if (!viaturaPorMac) {
          viaturaPorMac = await supabaseApi.buscarVeiculoPorMac(macConectado, tenantAlvo);
        }

        if (cancelado || iniciandoAutonomoRef.current) return;

        if (viaturaPorMac) {
          setMacPendenteVinculo(null);
          ultimoMacModalAbertoRef.current = '';
          iniciandoAutonomoRef.current = true;
          console.log(`[Zero-Touch MAC] Adaptador OBD2 (${macConectado}) conectado! Iniciando turno automático na viatura ${viaturaPorMac.placa}...`);
          try { audioFeedback.tocarInicioCorrida(); } catch {}

          try {
            await assumirViaturaOperacional(viaturaPorMac);
          } finally {
            setTimeout(() => { iniciandoAutonomoRef.current = false; }, 3000);
          }
          return;
        }

        // ELM327 conectou, mas o MAC ainda não está vinculado a nenhuma viatura:
        // abre automaticamente o modal 'Selecionar Viatura' (com opção de QR Code ou lista) para vincular ao confirmar.
        setMacPendenteVinculo(macConectado);
        if (ultimoMacModalAbertoRef.current !== macConectado && !selecaoManualAberta && !cameraAberta) {
          ultimoMacModalAbertoRef.current = macConectado;
          console.log(`[Zero-Touch MAC] ELM327 conectado (${macConectado}) ainda sem viatura vinculada. Abrindo modal Selecionar Viatura...`);
          abrirSelecaoManual();
        }
      } catch (err) {
        console.warn('[Zero-Touch MAC] Falha ao vincular viatura automaticamente pelo MAC conectado:', err);
      }
    })();

    return () => {
      cancelado = true;
    };
  }, [sessaoAtiva, motorista, veiculosDisponiveis, obdData.conectado, obdData.dispositivoMac, iniciandoTurno, activeTenant?.id, selecaoManualAberta, cameraAberta]);

  // 3.5 Gatilho Autônomo de Início (Zero-Touch Start)
  useEffect(() => {
    if (modoOperacaoCorridas === 'manual') return; // Se for estritamente manual, não auto-inicia
    if (sessaoAtiva || iniciandoTurno || iniciandoAutonomoRef.current) return;
    if (!motorista || veiculosDisponiveis.length === 0) return;

    const obdAoVivo = obdBluetoothService.getTelemetria();
    const obdConectado = obdBluetoothService.isConnectedDevice() || obdData.conectado || obdAoVivo.conectado;
    const macConectado = normalizarMacBluetooth(obdAoVivo.dispositivoMac || obdData.dispositivoMac || obdBluetoothService.getConnectedMac());
    const rpmAtual = Number(obdAoVivo.rpm || obdData.rpm || 0);
    const tensaoAtual = Number(obdAoVivo.tensaoBateria || obdData.tensaoBateria || 0);
    const velAtual = Number(velocidade || 0);

    // Cooldown pós-encerramento: bloqueia nova abertura por 20000ms (20s), exceto se houver deslocamento real (>= 5 km/h) ou aceleração confirmada (> 1200 RPM com OBD conectado)
    const tempoDesdeUltimoEncerramento = Date.now() - ultimoEncerramentoRef.current;
    if (tempoDesdeUltimoEncerramento < 20000) {
      const movimentoReal = velAtual >= 5;
      const aceleracaoReal = Boolean(obdConectado) && rpmAtual > 1200;
      if (!movimentoReal && !aceleracaoReal) {
        return;
      }
    }

    // Critério Zero-Touch: RPM de motor ligado (>400), alternador carregando (>= 13.2V) ou veículo em deslocamento (> 3.5 km/h)
    const ignicaoLigada = (obdConectado && (rpmAtual > 400 || tensaoAtual >= 13.2)) || (velAtual >= 3.5);

    if (ignicaoLigada) {
      // Identifica a viatura priorizando: 1) MAC OBD2 conectado -> 2) vínculo cadastrado do motorista -> 3) primeira disponível do tenant
      const viaturaAlvo =
        (macConectado
          ? veiculosDisponiveis.find(
              (v: Veiculo) =>
                normalizarMacBluetooth(
                  v.obd_mac_bluetooth ||
                    v.bluetooth_mac_dispositivo ||
                    v.dispositivo?.mac_bluetooth ||
                    v.dispositivo?.identificador_hardware
                ) === macConectado
            )
          : undefined) ||
        veiculosDisponiveis.find((v: Veiculo) => v.motorista_id === motorista.id) ||
        veiculosDisponiveis[0];

      if (viaturaAlvo) {
        iniciandoAutonomoRef.current = true;
        console.log(`[Zero-Touch] Ignição detectada (RPM: ${rpmAtual}, Tensão: ${tensaoAtual}V, Vel: ${velAtual}km/h). Iniciando corrida para viatura ${viaturaAlvo.placa}...`);
        
        // Feedback auditivo e háptico: "Pode Ir"
        audioFeedback.tocarInicioCorrida();

        assumirViaturaOperacional(viaturaAlvo)
          .catch(err => {
            console.error('[Zero-Touch] Erro ao iniciar corrida autônoma:', err);
          })
          .finally(() => {
            setTimeout(() => { iniciandoAutonomoRef.current = false; }, 3000);
          });
      }
    }
  }, [sessaoAtiva, motorista, veiculosDisponiveis, obdData.rpm, obdData.tensaoBateria, obdData.conectado, velocidade, modoOperacaoCorridas, iniciandoTurno]);

  // 4. Contador de Tempo do Turno Ativo (ESTADO B) e Temporizador de Veículo Parado
  useEffect(() => {
    if (!sessaoAtiva || !sessaoAtiva.iniciado_em) return;

    const interval = setInterval(() => {
      const inicio = new Date(sessaoAtiva.iniciado_em).getTime();
      const diffMs = Math.max(0, Date.now() - inicio);

      const horas = Math.floor(diffMs / 3600000);
      const minutos = Math.floor((diffMs % 3600000) / 60000);
      const segundos = Math.floor((diffMs % 60000) / 1000);

      const pad = (n: number) => n.toString().padStart(2, '0');
      setDuracaoTurno(`${pad(horas)}:${pad(minutos)}:${pad(segundos)}`);

      if (ultimaVelocidadeRef.current <= 2) {
        setTempoParado(prev => prev + 1);
      } else {
        setTempoParado(0);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [sessaoAtiva]);

  // 4.1 Monitoramento de Ignição e Auto-Checkout sem Ação Humana (Fonte Única e Rápida)
  // Regra de Corrida Única: NÃO encerrar em paradas de semáforo com motor ligado (RPM > 0 ou marcha lenta).
  // Centraliza o gatilho de encerramento por motor desligado: ignicao === false, queda consistente de rpm === 0
  // com velocidade < 1.5 sem deslocamento real, ou perda prolongada de sinal/resposta OBD2 durante sessão ativa.
  // Zera imediatamente rpm, temperaturaMotor, tensaoBateria e velocidade no painel/ponteiros e dispara
  // processarEncerramentoAutomaticoTurno ao cumprir a tolerância, mesmo quando o OBD2 para de emitir pacotes.
  useEffect(() => {
    if (!sessaoAtiva?.id) {
      inicioCorteIgnicaoRef.current = null;
      ciclosSemMotorIgnicaoRef.current = 0;
      return;
    }

    // Ao iniciar/retomar uma sessão ativa, garante estado limpo de detecção de ignição
    motorDesligadoCorteRef.current = false;
    setMotorDesligadoUi(false);
    inicioCorteIgnicaoRef.current = null;
    ciclosSemMotorIgnicaoRef.current = 0;
    const obdInicial = obdBluetoothService.getTelemetria();
    teveLeituraObdNaSessaoRef.current =
      obdBluetoothService.isConnectedDevice() ||
      obdInicial.status === 'conectado_bluetooth' ||
      obdInicial.rpm > 0;

    const verificarEstadoIgnicao = async () => {
      const sessaoCorrente = sessaoAtivaRef.current;
      const veiculoCorrente = veiculoAtivoRef.current;
      if (!sessaoCorrente || encerrandoRef.current) return;

      // Leitura em tempo real direta do serviço e das refs (independente de novos eventos OBD2 ou re-renders)
      const telemetriaAoVivo = obdBluetoothService.getTelemetria();
      const telemetriaAtual = obdDataRef.current;
      const tempoSemRespostaObdMs = Date.now() - obdBluetoothService.getUltimoPacoteRecebidoTime();
      const obdConectado = obdBluetoothService.isConnectedDevice() || telemetriaAoVivo.status === 'conectado_bluetooth';
      const obdLeituraFresca = obdConectado && tempoSemRespostaObdMs < 5000;

      // REGRA DE SEGUNDO PLANO:
      // Em segundo plano (visibilityState === 'hidden'), só aciona corte se a ECU confirmou ignicao === false
      // ou se o link Bluetooth do ELM327 efetivamente caiu/parou de responder (>= 7s) com veículo parado.
      const emSegundoPlano = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const ignicaoExplicitamenteFalsa = telemetriaAoVivo.ignicao === false || telemetriaAtual?.ignicao === false;
      const quedaRealBluetoothBg = (!obdConectado && tempoSemRespostaObdMs >= 7000) || tempoSemRespostaObdMs >= 8000;
      if (emSegundoPlano && !ignicaoExplicitamenteFalsa && !quedaRealBluetoothBg) {
        inicioCorteIgnicaoRef.current = null;
        return;
      }

      if (obdConectado || telemetriaAoVivo.rpm > 0) {
        teveLeituraObdNaSessaoRef.current = true;
      }

      // Invalida leituras congeladas do OBD2 quando a conexão caiu ou a ECU parou de responder (>= 5s),
      // evitando que valores antigos (ex.: RPM 850 ou tensão >= 13.2V) bloqueiem a detecção de motor desligado.
      const rpmEfetivo = obdLeituraFresca ? Math.max(0, Number(telemetriaAoVivo.rpm ?? 0)) : 0;
      const tensaoEfetiva = obdLeituraFresca ? Number(telemetriaAoVivo.tensaoBateria ?? 0) : 0;
      const velObdEfetiva = obdLeituraFresca ? Math.max(0, Number(telemetriaAoVivo.velocidade ?? 0)) : 0;
      const velGpsEfetiva = Math.max(Number(ultimaVelocidadeRef.current || 0), Number(velocidadeRef.current || 0));
      const velEfetiva = Math.max(velObdEfetiva, velGpsEfetiva);
      const semDeslocamentoReal = velEfetiva < 1.5;

      // Proteção estrita para operação normal: motor rodando (RPM > 0) ou deslocamento real (>= 1.5 km/h)
      // NUNCA é corte de ignição (semáforo/marcha lenta com motor ligado nunca encerra a corrida).
      if (rpmEfetivo > 0 || !semDeslocamentoReal) {
        inicioCorteIgnicaoRef.current = null;
        ciclosSemMotorIgnicaoRef.current = 0;
        if (motorDesligadoCorteRef.current) {
          motorDesligadoCorteRef.current = false;
          setMotorDesligadoUi(false);
        }
        return;
      }

      // Identifica se a sessão está em contexto OBD2/ECU (evita falso positivo em veículo GPS-celular puro sem OBD2)
      const veiculoUsaObd = Boolean(
        veiculoCorrente?.tipo_fonte_rastreamento === 'obd_bluetooth' ||
        veiculoCorrente?.tipo_fonte_rastreamento === 'obd2' ||
        veiculoCorrente?.tipo_fonte_rastreamento === 'hibrido' ||
        (veiculoCorrente as any)?.leitor_obd_id ||
        (veiculoCorrente as any)?.id_obd
      );
      const contextoObdAtivo =
        obdConectado ||
        teveLeituraObdNaSessaoRef.current ||
        veiculoUsaObd ||
        ignicaoExplicitamenteFalsa;

      if (!contextoObdAtivo) {
        inicioCorteIgnicaoRef.current = null;
        ciclosSemMotorIgnicaoRef.current = 0;
        return;
      }

      ciclosSemMotorIgnicaoRef.current += 1;

      // Janela rápida e sustentada de 6–8 segundos (alvo: 7s) ao detectar motor desligado:
      // RPM = 0 + velocidade = 0 km/h + (queda de tensão < 12.8V / 0.0V OU perda de resposta ECU OU ignicao === false).
      // Não fica preso por tolerancia_parada_minutos nem trava o cockpit em 'Turno Ativo' com '0 RPM / 0.0 V'.
      const quedaTensaoOuPerdaEcu =
        ignicaoExplicitamenteFalsa ||
        !obdConectado ||
        tempoSemRespostaObdMs >= 4500 ||
        tensaoEfetiva <= 0 ||
        tensaoEfetiva < 12.8;

      const motorDesligado =
        (quedaTensaoOuPerdaEcu && ciclosSemMotorIgnicaoRef.current >= 1) ||
        ciclosSemMotorIgnicaoRef.current >= 2;

      if (motorDesligado) {
        if (!inicioCorteIgnicaoRef.current) {
          inicioCorteIgnicaoRef.current = Date.now();
        }
        const segundosDesligado = (Date.now() - inicioCorteIgnicaoRef.current) / 1000;

        // Zera visualmente os indicadores de motor assim que confirmado >= 2s
        if (segundosDesligado >= 2 && !motorDesligadoCorteRef.current) {
          motorDesligadoCorteRef.current = true;
          setMotorDesligadoUi(true);
          zerarIndicadoresTelemetriaUi();
        }

        // Encerramento automático rápido após 7 segundos sustentados (janela 6–8s)
        const toleranciaCorteRapidoSegundos = 7;
        if (segundosDesligado >= toleranciaCorteRapidoSegundos && sessaoCorrente && !encerrandoRef.current) {
          console.log(`[Zero-Touch] Motor desligado confirmado após ${segundosDesligado.toFixed(1)}s (RPM=0, Tensão=${tensaoEfetiva}V, Vel=0). Encerrando turno automaticamente...`);
          encerrandoRef.current = true;
          inicioCorteIgnicaoRef.current = null;
          ciclosSemMotorIgnicaoRef.current = 0;

          await processarEncerramentoAutomaticoRef.current(String(sessaoCorrente.id), {
            sessaoSnapshot: sessaoCorrente,
            veiculoSnapshot: veiculoCorrente,
            motivoToast: 'Motor desligado. Corrida finalizada e distâncias salvas com sucesso.'
          });
        }
      }
    };

    const intervalo = setInterval(verificarEstadoIgnicao, 1000);
    return () => clearInterval(intervalo);
  }, [sessaoAtiva?.id]);

  // 5. Rastreamento e persistência contínua de telemetria no Supabase e CCO via watchPosition durante o turno
  useEffect(() => {
    if (!sessaoAtiva || !veiculoAtivo || !motorista) {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setVelocidade(0);
      return;
    }

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      console.warn('[CondutorPWA] Geolocalização não suportada no aparelho.');
      return;
    }

    const velMinimaConfig = veiculoAtivo.velocidade_minima_rastreio 
      || Number(typeof localStorage !== 'undefined' ? localStorage.getItem(`frotas360_vel_min_${veiculoAtivo.id}`) : null) 
      || 2.0;

    console.log('[CondutorPWA] Ativando watchPosition contínuo para a viatura:', veiculoAtivo.placa, 'Velocidade Mínima de Corte:', velMinimaConfig);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, speed, heading } = pos.coords;
        const precisaoGps = typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : 999;
        const agora = Date.now();

        // 0. Trava Estrita Anti-Teletransporte e Filtragem de Antena/Cache
        const pontoValido = filtrarPontoValido(
          { lat: latitude, lng: longitude, acuracia: precisaoGps },
          ultimoPontoCalculoVelRef.current ? {
            lat: ultimoPontoCalculoVelRef.current.lat,
            lng: ultimoPontoCalculoVelRef.current.lng,
            timestamp: ultimoPontoCalculoVelRef.current.time
          } : null
        );

        if (!pontoValido) {
          return;
        }

        // Filtro Anti-Salto no Retorno de Segundo Plano:
        // Ao voltar do estado suspenso (tela desbloqueada/foco), descarta o primeiro ponto caso desvie > 30m da última posição confirmada
        if (descartePrimeiroGpsAposRetornoRef.current) {
          descartePrimeiroGpsAposRetornoRef.current = false;
          if (ultimaPosicaoGravadaRef.current) {
            const desvioM = calcularDistanciaMetros(
              ultimaPosicaoGravadaRef.current.lat,
              ultimaPosicaoGravadaRef.current.lng,
              latitude,
              longitude
            );
            if (desvioM > 30) {
              console.warn(`[CondutorPWA] Primeiro ponto após retorno de segundo plano descartado (salto de ${desvioM.toFixed(1)}m > 30m).`);
              return;
            }
          }
        }

        // 1. Leitura bruta de velocidade do GPS e do OBD2 + fallback amortecido via Haversine em modo offline
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
        const speedGpsValido = speed !== null && speed !== undefined && !isNaN(speed) && speed >= 0;
        const velGpsBruta = speedGpsValido ? +(speed * 3.6).toFixed(1) : 0;
        const obdLive = obdBluetoothService.getTelemetria();
        const velObd = (obdLive.status === 'conectado_bluetooth' && obdLive.velocidade > 0) ? obdLive.velocidade : 0;

        let velFallbackHaversine = 0;

        // 2. Filtro contra Picos Absurdos de Velocidade (Spike Filter de Antena GPS) + Fallback Haversine
        if (ultimoPontoCalculoVelRef.current) {
          const ultLat = ultimoPontoCalculoVelRef.current.lat;
          const ultLng = ultimoPontoCalculoVelRef.current.lng;
          const ultTimestamp = ultimoPontoCalculoVelRef.current.time;
          const distM = calcularDistanciaMetros(ultLat, ultLng, latitude, longitude);
          const dtSeg = (agora - ultTimestamp) / 1000;

          if (dtSeg > 0 && dtSeg < 3) {
            const velCalculada = (distM / dtSeg) * 3.6;
            const deltaVelPorSeg = Math.abs(velGpsBruta - ultimaVelocidadeRef.current) / Math.max(0.5, dtSeg);
            if (velGpsBruta > 130 || velCalculada > 130 || (velObd === 0 && speedGpsValido && deltaVelPorSeg > 35)) {
              console.warn('[CondutorPWA] Spike de GPS descartado (ruído de antena):', { velGpsBruta, velCalculada: Math.round(velCalculada), distM: Math.round(distM), dtSeg });
              return;
            }
          }

          // Fallback amortecido via Haversine + deltaT quando coords.speed estiver ausente/negativo (ou zerado offline) e OBD2 sem velocidade
          if (velObd <= 0 && (!speedGpsValido || (isOffline && velGpsBruta < 1.5)) && dtSeg >= 0.5 && dtSeg <= 15 && distM >= 2 && precisaoGps <= 80) {
            const velHaversineBruta = Math.min(140, (distM / dtSeg) * 3.6);
            velFallbackHaversine = ultimaVelocidadeRef.current > 0
              ? +((velHaversineBruta * 0.65) + (ultimaVelocidadeRef.current * 0.35)).toFixed(1)
              : +velHaversineBruta.toFixed(1);
          }

          ultimoPontoCalculoVelRef.current = { lat: latitude, lng: longitude, time: agora };
        } else {
          ultimoPontoCalculoVelRef.current = { lat: latitude, lng: longitude, time: agora };
        }

        // 3. Velocidade Resiliente com Prioridade OBD2 e Deadband reduzido (>= 1.5 km/h em movimento real):
        const velGpsEfetiva = (speedGpsValido && velGpsBruta >= 1.5) ? velGpsBruta : Math.max(velGpsBruta, velFallbackHaversine);
        let velKmH = 0;
        if (velObd > 0) {
          velKmH = Math.round(velObd);
        } else if (velGpsEfetiva < 1.5) {
          velKmH = 0;
        } else {
          velKmH = Math.round(velGpsEfetiva);
        }

        if (velKmH >= 2 && velKmH <= 160 && velKmH > picoVelocidadeRef.current) {
          picoVelocidadeRef.current = velKmH;
        }

        ultimaVelocidadeRef.current = velKmH;

        // Atualização imediata e suave do velocímetro na interface (ClusterAnalogico) mesmo totalmente offline
        setVelocidade(velKmH);
        if (velObd <= 0 && velKmH >= 1.5) {
          obdBluetoothService.atualizarVelocidadeGpsFallback(velKmH);
        }

        // Calcula deslocamento em relação ao último ponto gravado no traçado
        let distanciaMetros = 0;
        if (ultimaPosicaoGravadaRef.current) {
          distanciaMetros = calcularDistanciaMetros(
            ultimaPosicaoGravadaRef.current.lat,
            ultimaPosicaoGravadaRef.current.lng,
            latitude,
            longitude
          );
        } else {
          distanciaMetros = 999; // Primeiro ponto do turno (origem)
        }

        const precisaoMaxTrajeto = isOffline ? 80 : 50;
        const emMovimentoReal = isOffline
          ? ((velKmH >= 1.5 && distanciaMetros >= 3) || (distanciaMetros >= 3 && precisaoGps <= 80))
          : (velKmH >= 1.5 && distanciaMetros >= 5);
        const statusOperacional = velKmH >= 1.5 ? 'em_transito' : 'parado_ligado';

        // Atualiza a viatura ativa na memória da tela
        setVeiculoAtivo(prev => prev ? {
          ...prev,
          ultima_latitude: emMovimentoReal ? latitude : prev.ultima_latitude,
          ultima_longitude: emMovimentoReal ? longitude : prev.ultima_longitude,
          ultima_velocidade: velKmH,
          ultimo_rumo: emMovimentoReal ? (heading || 0) : prev.ultimo_rumo,
          status_operacional: statusOperacional,
          ultima_atualizacao: 'Agora'
        } : null);

        // 4. Acúmulo de distância percorrida na corrida atual com Início Estrito em 0 m (bloqueia saltos frios/imprecisos)
        const idadeSessaoMs = inicioSessaoTimeRef.current > 0 ? (agora - inicioSessaoTimeRef.current) : 999999;
        const paradoNoArranque = idadeSessaoMs < 12000 && velGpsBruta < 1.5 && velObd < 1.5;

        // Se o veículo ainda está parado nos primeiros segundos ou com precisão > 25m, apenas ancora o primeiro fix preciso sem somar distância
        if (!ultimaPosicaoOdometroRef.current) {
          if (precisaoGps <= 25) {
            ultimaPosicaoOdometroRef.current = { lat: latitude, lng: longitude };
          }
        } else if (!paradoNoArranque && velKmH >= 1.5 && precisaoGps <= 25) {
          const distMetrosOdo = calcularDistanciaMetros(
            ultimaPosicaoOdometroRef.current.lat,
            ultimaPosicaoOdometroRef.current.lng,
            latitude,
            longitude
          );
          const distMinOdo = isOffline ? 3 : 5;

          // Acumula apenas com movimento real confirmado (vel >= 1.5 km/h) e boa precisão GPS (<= 25m)
          if (distMetrosOdo >= distMinOdo && distMetrosOdo <= 300) {
            distanciaGpsMetrosRef.current += Math.round(distMetrosOdo);

            // Odometria OBD2 integrada da ECU (Modalidade B)
            const obdAcum = obdBluetoothService.getDistanciaAcumuladaMetros();
            if (obdAcum > 0) {
              distanciaObdMetrosRef.current = obdAcum;
            }

            // Modalidade do veículo: decide distância final a exibir
            const tipoFonteAtual = veiculoAtivo.tipo_fonte_rastreamento || 'celular';
            let distFinalM = distanciaGpsMetrosRef.current;
            if (tipoFonteAtual === 'obd_bluetooth' && distanciaObdMetrosRef.current > 0) {
              distFinalM = distanciaObdMetrosRef.current;
            } else if (tipoFonteAtual === 'hibrido') {
              distFinalM = distanciaObdMetrosRef.current > 0 ? distanciaObdMetrosRef.current : distanciaGpsMetrosRef.current;
            }

            const novaDistKm = +(distFinalM / 1000).toFixed(2);
            distanciaTotalRef.current = novaDistKm;
            setDistanciaTotal(novaDistKm);
            ultimaPosicaoOdometroRef.current = { lat: latitude, lng: longitude };
          }
        }

        // Registra ponto no traçado local
        if (emMovimentoReal && precisaoGps <= precisaoMaxTrajeto) {
          setCoordenadasTrajeto(prev => [...prev, [latitude, longitude]]);
        }

        // 5. Gravação de Trajeto vs Parada Real (com registro periódico 8-10s em modo offline para rota contínua):
        const isPrimeiroPonto = !ultimaPosicaoGravadaRef.current;
        const tempoDesdeUltGravacaoMs = agora - (ultimaGravacaoHistoricoTimeRef.current || 0);
        const ignicaoAtivaOffline = velKmH >= 1.5 || obdLive.rpm > 0 || obdLive.ignicao !== false;
        const heartbeatOfflineRota = isOffline && tempoDesdeUltGravacaoMs >= 8000 && ignicaoAtivaOffline && precisaoGps <= 80;
        const deveGravarHistorico = isPrimeiroPonto || (emMovimentoReal && precisaoGps <= precisaoMaxTrajeto) || heartbeatOfflineRota;

        const tempoDesdeUltimoEnvio = agora - (ultimoEnvioTelemetriaTimeRef.current || 0);
        const deveEnviarD1 = deveGravarHistorico || (tempoDesdeUltimoEnvio >= 4000);

        if (deveEnviarD1) {
          ultimoEnvioTelemetriaTimeRef.current = agora;
          if (deveGravarHistorico) {
            ultimaGravacaoHistoricoTimeRef.current = agora;
            ultimaPosicaoGravadaRef.current = { lat: latitude, lng: longitude };
            ultimoHeadingGravadoRef.current = heading || 0;
          }

          const latEnvio = deveGravarHistorico ? latitude : (ultimaPosicaoGravadaRef.current?.lat ?? latitude);
          const lngEnvio = deveGravarHistorico ? longitude : (ultimaPosicaoGravadaRef.current?.lng ?? longitude);

          // Executa I/O com fonte única emissora (buffer deduplicado por sessao_id + segundo UTC; fallback automático para SQLite/IndexedDB se offline):
          Promise.resolve().then(async () => {
            const deviceIdSessao = String(sessaoAtiva.device_uuid || gpsTrackerService.getState().deviceUuid || 'app-condutor-apk');
            const dispIdFinal = String(veiculoAtivo.dispositivo_id || deviceIdSessao || 'app-condutor-apk');
            const tenantIdFinal = getTenantAtivoConsistente(sessaoAtiva.tenant_id || veiculoAtivo.tenant_id || motorista.tenant_id);

            // Garante sessao_id válido antes de enfileirar/gravar qualquer ponto (recupera ou cria sessão local no SQLite se ausente)
            let sessaoIdGarantido = (sessaoAtiva?.id && String(sessaoAtiva.id).trim() && String(sessaoAtiva.id) !== 'sem_sessao')
              ? String(sessaoAtiva.id)
              : (sessaoAtivaRef.current?.id ? String(sessaoAtivaRef.current.id) : '');

            if (!sessaoIdGarantido) {
              try {
                const sessLocal = sqliteStorage.isAvailable() ? await sqliteStorage.obterSessaoAtivaLocal() : null;
                if (sessLocal?.id) {
                  sessaoIdGarantido = String(sessLocal.id);
                } else {
                  sessaoIdGarantido = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `sess-${agora}`;
                  if (sqliteStorage.isAvailable()) {
                    await sqliteStorage.salvarSessaoLocal({
                      id: sessaoIdGarantido,
                      veiculo_id: veiculoAtivo.id,
                      motorista_id: motorista.id,
                      tenant_id: tenantIdFinal,
                      iniciada_em: new Date(agora).toISOString(),
                      odometro_inicial: Number(veiculoAtivo.odometro_km) || 0
                    });
                  }
                }
              } catch {
                sessaoIdGarantido = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `sess-${agora}`;
              }
            }

            // 0. Cálculo contínuo de Haversine em metros e anti-drift
            let deltaMetrosCalculado = 0;
            if (ultimaCoordenadaHaversineRef.current) {
              const hDist = calcularHaversineMetros(
                ultimaCoordenadaHaversineRef.current.lat,
                ultimaCoordenadaHaversineRef.current.lng,
                latEnvio,
                lngEnvio
              );
              // Filtro de ruído anti-drift: se a distância for inferior a 2 metros e a velocidade for 0, atribui 0.00
              if (hDist < 2 && velKmH === 0) {
                deltaMetrosCalculado = 0.00;
              } else {
                deltaMetrosCalculado = hDist;
                ultimaCoordenadaHaversineRef.current = { lat: latEnvio, lng: lngEnvio };
              }
            } else {
              deltaMetrosCalculado = 0.00;
              ultimaCoordenadaHaversineRef.current = { lat: latEnvio, lng: lngEnvio };
            }

            const odoBase = Number(veiculoAtivo.odometro_km) || 0;
            const odoAtual = +(odoBase + distanciaTotalRef.current).toFixed(2);
            const precisaoGpsSegura = Math.round((precisaoGps || 5) * 10) / 10;

            try {
              // 1. Acúmulo de consumo real de combustível em litros segundo a segundo
              const conexaoObdAtiva = obdLive.status === 'conectado_bluetooth' && obdLive.rpm > 0;
              const intervaloSegundos = Math.max(0.5, Math.min(10, (agora - (ultimoConsumoTimestampRef.current || agora)) / 1000));
              ultimoConsumoTimestampRef.current = agora;

              if (conexaoObdAtiva) {
                // Cálculo de consumo com base no MAF/L_h ou km/L instantâneo
                const metricasEcu = telemetriaService.calcularMetricas({
                  velocidade_kmh: velKmH,
                  rpm: obdLive.rpm,
                  temperatura_motor: obdLive.temperaturaMotor,
                  tensao_bateria_v: obdLive.tensaoBateria,
                  nivel_combustivel_pct: obdLive.nivelCombustivel,
                  ignicao: 1,
                  tipo_combustivel: veiculoAtivo.tipo_combustivel
                });

                if (metricasEcu.consumo_lh > 0) {
                  const deltaLitros = (metricasEcu.consumo_lh / 3600) * intervaloSegundos;
                  litrosConsumidosSessaoRef.current += deltaLitros;
                } else if (metricasEcu.km_l > 0 && velKmH > 0) {
                  const deltaLitros = (velKmH / metricasEcu.km_l) * (intervaloSegundos / 3600);
                  litrosConsumidosSessaoRef.current += deltaLitros;
                }
              }

              const consumoInstantaneo = (obdLive.maf && obdLive.maf > 0 && velKmH > 0)
                ? Number((velKmH / ((obdLive.maf * 3600) / 10512)).toFixed(1))
                : (velKmH >= 3.5 ? 12.0 : 0);
              const litrosConsumidosSessao = litrosConsumidosSessaoRef.current;
              const mediaRealSessaoKml = (distanciaTotalRef.current > 0 && litrosConsumidosSessao > 0)
                ? Number((distanciaTotalRef.current / litrosConsumidosSessao).toFixed(1))
                : null;

              const dadosExtrasPayload = {
                nivel_combustivel: obdLive.nivelCombustivel > 0 ? obdLive.nivelCombustivel : undefined,
                consumo_instantaneo_kml: Number(consumoInstantaneo.toFixed(1)),
                litros_consumidos_sessao: Number(litrosConsumidosSessao.toFixed(3)),
                media_real_sessao_kml: mediaRealSessaoKml,
                origem_consumo: conexaoObdAtiva ? 'obd2_ecu' : 'estimativa_gps'
              };

              if (obdLive.rpm > 0) {
                ultimoRpmValidoRef.current = { rpm: obdLive.rpm, time: agora };
              }
              const rpmRecenteValido = (agora - ultimoRpmValidoRef.current.time <= 8000) ? ultimoRpmValidoRef.current.rpm : 0;
              const rpmResilientePonto = motorDesligadoCorteRef.current
                ? 0
                : (obdLive.rpm > 0
                  ? obdLive.rpm
                  : (velKmH >= 2
                    ? (rpmRecenteValido > 0 ? rpmRecenteValido : Math.min(4500, Math.round(900 + velKmH * 38)))
                    : (rpmRecenteValido > 0 && obdLive.tensaoBateria >= 13.0 ? rpmRecenteValido : 0)));

              if (deveGravarHistorico || isPrimeiroPonto) {
                // Fonte única de pontos TRACKING_BATCH, deduplicada em memória por (sessao_id + segundo UTC)
                adicionarPontoBufferDeduplicado({
                  sessaoId: sessaoIdGarantido,
                  veiculoId: veiculoAtivo.id,
                  tenantId: tenantIdFinal,
                  latitude: latEnvio,
                  longitude: lngEnvio,
                  velocidade: velKmH,
                  rpm: rpmResilientePonto,
                  ignicao: motorDesligadoCorteRef.current ? 0 : ((rpmResilientePonto > 0 || velKmH >= 1.5) ? 1 : (obdLive.ignicao === false ? 0 : 1)),
                  distanciaPercorridaM: deltaMetrosCalculado,
                  odometroKm: odoAtual,
                  precisaoGps: precisaoGpsSegura,
                  tensaoBateria: obdLive.tensaoBateria > 0 ? obdLive.tensaoBateria : undefined,
                  temperaturaMotor: obdLive.temperaturaMotor > 0 ? obdLive.temperaturaMotor : undefined,
                  rumo: heading || 0,
                  capturadoEm: new Date(agora).toISOString()
                });

                // Se offline (persiste imediatamente na fila SQLite/IndexedDB), ou se atingir 3 pontos / 1º ponto, descarrega buffer
                if (isOffline || bufferPontosSupabaseRef.current.length >= 3 || isPrimeiroPonto) {
                  descarregarBufferSupabase().catch(() => {});
                }
              }

              // Se houver corte de ignição detectado, bloqueia imediatamente o envio de telemetria residual
              if (motorDesligadoCorteRef.current || (rpmResilientePonto === 0 && velKmH === 0 && obdData.ignicao === false)) {
                return;
              }

              const resEnvio = await supabaseApi.enviarTelemetriaPosicao({
                veiculo_id: veiculoAtivo.id,
                tenant_id: tenantIdFinal,
                dispositivo_id: dispIdFinal,
                device_uuid: deviceIdSessao,
                motorista_id: motorista.id,
                sessao_id: sessaoIdGarantido,
                latitude: latEnvio,
                longitude: lngEnvio,
                velocidade: velKmH,
                rumo: heading || 0,
                ignicao: (rpmResilientePonto > 0 || velKmH >= 1.5) ? 1 : (motorDesligadoCorteRef.current ? 0 : (obdData.ignicao ? 1 : 0)),
                rpm: rpmResilientePonto,
                temperatura_motor: obdLive.temperaturaMotor > 0 ? obdLive.temperaturaMotor : undefined,
                tensao_bateria: obdLive.tensaoBateria > 0 ? obdLive.tensaoBateria : undefined,
                nivel_combustivel: obdLive.nivelCombustivel > 0 ? obdLive.nivelCombustivel : undefined,
                odometro_km: odoAtual,
                precisao_gps: precisaoGpsSegura,
                distancia_percorrida_m: deltaMetrosCalculado,
                dados_extras_json: dadosExtrasPayload,
                status_operacional: velKmH >= 1.5 ? 'em_transito' : 'parado_ligado',
                // Deduplicação cirúrgica: histórico já é gravado via bufferPontosSupabaseRef em lotes.
                // enviarTelemetriaPosicao mantém apenas a atualização instantânea do snapshot da viatura no CCO.
                gravar_historico: false
              });

              if (resEnvio) {
                // Assim que confirmar conectividade, drena eventuais pontos retidos na fila offline
                descarregarFilaOffline();
              }
            } catch (err) {
              // Conexão oscilou ou 4G caiu: descarregarBufferSupabase persiste o lote na fila offline durável
              console.warn('[CondutorPWA] Rede instável: ponto retido para sincronização posterior:', err);
            }
          });
        }
      },
      (err) => console.error('Erro de GPS no telemóvel:', err),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );

    watchIdRef.current = watchId;

    // Batimento cardíaco contínuo (a cada 4 segundos) para garantir envio ao Supabase mesmo com veículo parado
    const heartbeatTimer = setInterval(() => {
      const agora = Date.now();
      const tempoDesdeUltimoEnvio = agora - (ultimoEnvioTelemetriaTimeRef.current || 0);
      if (tempoDesdeUltimoEnvio < 4000) return;

      ultimoEnvioTelemetriaTimeRef.current = agora;
      const obdLive = obdBluetoothService.getTelemetria();
      const velObd = (obdLive.status === 'conectado_bluetooth' && obdLive.velocidade > 0) ? obdLive.velocidade : 0;
      const velKmH = velObd >= 1.5
        ? Math.round(velObd)
        : (ultimaVelocidadeRef.current >= 1.5 ? Math.round(ultimaVelocidadeRef.current) : 0);

      // Se a ignição foi cortada/desligada, bloqueia imediatamente o envio residual
      if (motorDesligadoCorteRef.current || (obdLive.ignicao === false && obdLive.rpm <= 0 && velKmH < 1.5)) return;

      if (obdLive.rpm > 0) {
        ultimoRpmValidoRef.current = { rpm: obdLive.rpm, time: agora };
      }
      const rpmRecenteHb = (agora - ultimoRpmValidoRef.current.time <= 8000) ? ultimoRpmValidoRef.current.rpm : 0;
      const rpmHbEfetivo = obdLive.rpm > 0
        ? obdLive.rpm
        : (obdData.rpm > 0
          ? obdData.rpm
          : (velKmH >= 2
            ? (rpmRecenteHb > 0 ? rpmRecenteHb : Math.min(4500, Math.round(900 + velKmH * 38)))
            : (rpmRecenteHb > 0 && (obdLive.tensaoBateria >= 13.0 || obdData.tensaoBateria >= 13.0) ? rpmRecenteHb : 0)));

      const sessaoAtivaHb = sessaoAtiva || sessaoAtivaRef.current;
      const sessaoIdHb = sessaoAtivaHb?.id ? String(sessaoAtivaHb.id) : null;
      const deveTransmitir = Boolean(sessaoIdHb) && (velKmH >= 1.5 || rpmHbEfetivo > 0);
      if (!deveTransmitir || !sessaoIdHb) return;

      const latEnvio = ultimaPosicaoGravadaRef.current?.lat
        ?? ultimoPontoCalculoVelRef.current?.lat
        ?? null;
      const lngEnvio = ultimaPosicaoGravadaRef.current?.lng
        ?? ultimoPontoCalculoVelRef.current?.lng
        ?? null;

      if (latEnvio === null || lngEnvio === null) {
        return;
      }

      const isPrimeiroPonto = !ultimaPosicaoGravadaRef.current;
      if (isPrimeiroPonto) {
        ultimaPosicaoGravadaRef.current = { lat: latEnvio, lng: lngEnvio };
      }

      const deviceIdSessao = String(sessaoAtivaHb?.device_uuid || gpsTrackerService.getState().deviceUuid || 'app-condutor-apk');
      const dispIdFinal = String(veiculoAtivo.dispositivo_id || deviceIdSessao || 'app-condutor-apk');
      const tenantIdFinal = getTenantAtivoConsistente(sessaoAtivaHb?.tenant_id || veiculoAtivo.tenant_id || motorista.tenant_id);

      const odoBaseHb = Number(veiculoAtivo.odometro_km) || 0;
      const odoAtualHb = +(odoBaseHb + distanciaTotalRef.current).toFixed(2);

      const conexaoObdAtivaHb = obdLive.status === 'conectado_bluetooth' && obdLive.rpm > 0;
      const consumoInstantaneoHb = (obdLive.maf && obdLive.maf > 0 && velKmH > 0)
        ? Number((velKmH / ((obdLive.maf * 3600) / 10512)).toFixed(1))
        : (velKmH >= 1.5 ? 12.0 : 0);
      const litrosConsumidosHb = litrosConsumidosSessaoRef.current;
      const mediaRealHb = (distanciaTotalRef.current > 0 && litrosConsumidosHb > 0)
        ? Number((distanciaTotalRef.current / litrosConsumidosHb).toFixed(1))
        : null;

      // A gravação em historico_posicoes é centralizada exclusivamente em bufferPontosSupabaseRef (TRACKING_BATCH).
      // supabaseApi.enviarTelemetriaPosicao atualiza o snapshot da viatura no CCO sem criar linhas duplicadas.
      supabaseApi.enviarTelemetriaPosicao({
        veiculo_id: veiculoAtivo.id,
        tenant_id: tenantIdFinal,
        dispositivo_id: dispIdFinal,
        device_uuid: deviceIdSessao,
        motorista_id: motorista.id,
        sessao_id: sessaoIdHb,
        latitude: latEnvio,
        longitude: lngEnvio,
        velocidade: velKmH,
        rumo: ultimoHeadingGravadoRef.current || 0,
        ignicao: (rpmHbEfetivo > 0 || velKmH >= 1.5) ? 1 : 1,
        rpm: rpmHbEfetivo,
        temperatura_motor: obdLive.temperaturaMotor > 0 ? obdLive.temperaturaMotor : undefined,
        tensao_bateria: obdLive.tensaoBateria > 0 ? obdLive.tensaoBateria : undefined,
        nivel_combustivel: obdLive.nivelCombustivel > 0 ? obdLive.nivelCombustivel : undefined,
        odometro_km: odoAtualHb,
        precisao_gps: 5.0,
        distancia_percorrida_m: 0.00,
        dados_extras_json: {
          nivel_combustivel: obdLive.nivelCombustivel > 0 ? obdLive.nivelCombustivel : undefined,
          consumo_instantaneo_kml: Number(consumoInstantaneoHb.toFixed(1)),
          litros_consumidos_sessao: Number(litrosConsumidosHb.toFixed(3)),
          media_real_sessao_kml: mediaRealHb,
          origem_consumo: conexaoObdAtivaHb ? 'obd2_ecu' : 'estimativa_gps'
        },
        status_operacional: velKmH >= 1.5 ? 'em_transito' : 'parado_ligado',
        gravar_historico: false
      }).then((ok) => {
        if (ok) {
          descarregarFilaOffline();
        }
      }).catch(() => {});
    }, 1500);

    // Timer periódico de 6 segundos para descarregar o buffer de telemetria em batch no Supabase e fila offline
    const batchTimer = setInterval(() => {
      descarregarBufferSupabase().catch(() => {});
      descarregarFilaOffline().catch(() => {});
    }, 6000);

    return () => {
      clearInterval(heartbeatTimer);
      clearInterval(batchTimer);
      descarregarBufferSupabase().catch(() => {});
      if (watchId !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchId);
      }
      watchIdRef.current = null;
    };
  }, [sessaoAtiva?.id, veiculoAtivo?.id, motorista?.id]);

  // 6. Prevenção de Tela Apagada e Reativação de GPS para iPhone (iOS Safari)
  useEffect(() => {
    if (!sessaoAtiva) {
      liberarWakeLock(true);
      return;
    }

    // Ativa Screen WakeLock se houver sessão ativa
    solicitarWakeLock();

    const handleVisibilityChange = async () => {
      if (document.visibilityState === 'visible' && typeof Capacitor !== 'undefined' && !Capacitor.isNativePlatform()) {
        fetch('https://frotas360.vercel.app/version.json?nocache=' + Date.now())
          .then(res => (res.ok ? res.json() : null))
          .then(data => {
            if (data && data.build) {
              const buildAtual = localStorage.getItem('frotas360_app_build');
              if (buildAtual !== data.build) {
                localStorage.setItem('frotas360_app_build', data.build);
                if (!(sessaoAtiva && ultimaVelocidadeRef.current >= 2)) {
                  window.location.href = window.location.origin + window.location.pathname + '?v=' + data.build;
                }
              }
            }
          })
          .catch(() => {});
      }

      if (document.visibilityState === 'visible' && sessaoAtiva) {
        // Marca flag para descartar primeiro GPS ruidoso após retorno de segundo plano se desviar > 30m
        descartePrimeiroGpsAposRetornoRef.current = true;

        // Reativa o WakeLock se o sistema operacional tiver suspendido ao alternar abas ou bloquear tela
        solicitarWakeLock();
        if ('wakeLock' in navigator) {
          try {
            await (navigator as any).wakeLock.request('screen');
          } catch (e) {}
        }
        // Força uma leitura imediata de posição para acordar o sensor GPS do iPhone/Android
        if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
          navigator.geolocation.getCurrentPosition(() => {}, () => {}, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
        }

        // 1. Reidratação Imediata do Snapshot Consolidado no Serviço Nativo Android
        if (typeof window !== 'undefined' && typeof (window as any).NativeForegroundService?.getTelemetrySnapshot === 'function') {
          try {
            const rawSnap = (window as any).NativeForegroundService.getTelemetrySnapshot();
            if (rawSnap) {
              const snap = typeof rawSnap === 'string' ? JSON.parse(rawSnap) : rawSnap;
              if (snap && typeof snap.velocidade === 'number') {
                const velSnap = snap.velocidade >= 3.5 ? snap.velocidade : 0;
                setVelocidade(velSnap);
                ultimaVelocidadeRef.current = velSnap;
                if (velSnap > picoVelocidadeRef.current) picoVelocidadeRef.current = velSnap;
              }
              if (snap && (
                (typeof snap.rpm === 'number' && snap.rpm > 0) ||
                (typeof snap.temperatura_motor === 'number' && snap.temperatura_motor > 0) ||
                (typeof snap.tensao_bateria === 'number' && snap.tensao_bateria > 0)
              )) {
                setObdData(prev => ({
                  ...prev,
                  rpm: typeof snap.rpm === 'number' && snap.rpm > 0 ? snap.rpm : prev.rpm,
                  temperaturaMotor: typeof snap.temperatura_motor === 'number' && snap.temperatura_motor > 0 ? snap.temperatura_motor : prev.temperaturaMotor,
                  tensaoBateria: typeof snap.tensao_bateria === 'number' && snap.tensao_bateria > 0 ? snap.tensao_bateria : prev.tensaoBateria,
                  maf: typeof snap.maf === 'number' && snap.maf > 0 ? snap.maf : prev.maf,
                  nivelCombustivel: typeof snap.nivel_combustivel === 'number' && snap.nivel_combustivel > 0 ? snap.nivel_combustivel : prev.nivelCombustivel,
                  ignicao: Boolean(snap.ignicao)
                }));
                if (typeof snap.rpm === 'number' && snap.rpm > (picoRpmRef.current || 0)) picoRpmRef.current = Math.round(snap.rpm);
                if (typeof snap.temperatura_motor === 'number' && snap.temperatura_motor > 0 && (picoTempRef.current === null || snap.temperatura_motor > picoTempRef.current)) {
                  picoTempRef.current = Math.round(snap.temperatura_motor);
                }
                if (typeof snap.tensao_bateria === 'number' && snap.tensao_bateria > 0 && (minTensaoRef.current === null || snap.tensao_bateria < minTensaoRef.current)) {
                  minTensaoRef.current = Number(snap.tensao_bateria.toFixed(1));
                }
              }
              if (snap && typeof snap.odometro_km === 'number' && snap.odometro_km > 0) {
                const odoBase = Number(veiculoAtivo?.odometro_km) || 0;
                const distCalculada = +(snap.odometro_km - odoBase).toFixed(2);
                if (distCalculada > distanciaTotalRef.current) {
                  distanciaTotalRef.current = distCalculada;
                  setDistanciaTotal(distCalculada);
                }
              }
              if (snap && typeof snap.latitude === 'number' && typeof snap.longitude === 'number' && snap.latitude !== 0 && snap.longitude !== 0) {
                ultimaPosicaoOdometroRef.current = { lat: snap.latitude, lng: snap.longitude };
                ultimaPosicaoGravadaRef.current = { lat: snap.latitude, lng: snap.longitude };
                setCoordenadasTrajeto(prev => {
                  const jaExiste = prev.some(([lat, lng]) => Math.abs(lat - snap.latitude) < 0.0001 && Math.abs(lng - snap.longitude) < 0.0001);
                  return jaExiste ? prev : [...prev, [snap.latitude, snap.longitude]];
                });
              }
            }
          } catch (eSnap) {
            console.warn('[PainelCondutor] Falha ao reidratar snapshot nativo:', eSnap);
          }
        }

        // 2. Acorda imediatamente o canal OBD2/Bluetooth para atualizar leituras
        obdBluetoothService.reidratarAposRetornoTela();

        // 3. Descarrega fila offline local (SQLite/Supabase) de forma idempotente e segura
        descarregarFilaOffline();
        telemetriaQueue.descarregarParaSupabase().catch((errSync) => {
          const errDetail = errSync?.message || JSON.stringify(errSync);
          console.warn(`[PainelCondutor] Aviso ao descarregar fila SQLite no retorno de tela: ${errDetail}`);
        });
      }
    };

    const handleOnline = () => {
      console.log('[PainelCondutor] Conexão de rede restabelecida: descarregando fila SQLite para Supabase...');
      descarregarFilaOffline();
      telemetriaQueue.descarregarParaSupabase().catch(() => {});
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    // Loop de sincronização e watchdog de alta reatividade (1.5s) para resposta rápida de ignição
    const syncInterval = setInterval(() => {
      if (sessaoAtiva) {
        descarregarFilaOffline();

        // 3. Automação Zero Toque, Modo de Operação (Modo A vs Modo B) e Watchdog de Encerramento Automático
        const configAtual = parametrizacaoRef.current;
        const modoEncerramento = (configAtual?.modo_encerramento_viagem as 'MODO_A_PARADAS' | 'MODO_B_IMEDIATO') || 'MODO_B_IMEDIATO';
        const rawTol =
          configAtual?.tempo_tolerancia_desligado_minutos ??
          configAtual?.tolerancia_motor_desligado_minutos ??
          (configAtual as any)?.tolerancia_parada_minutos;

        // Se for exatamente 0 ou string "0", assume 0 estrito
        const tempoToleranciaMinutos = (rawTol !== undefined && rawTol !== null && !isNaN(Number(rawTol)))
          ? Number(rawTol)
          : (modoEncerramento === 'MODO_A_PARADAS' ? 10 : 0);

        // Leitura em tempo real direta do serviço (evita valores congelados no React State)
        const telemetriaAoVivo = obdBluetoothService.getTelemetria();
        const tempoSemRespostaObdMs = Date.now() - obdBluetoothService.getUltimoPacoteRecebidoTime();
        const emSegundoPlano = typeof document !== 'undefined' && document.visibilityState === 'hidden';

        // RPM e Velocidade estritos do ELM327 / GPS
        // Em segundo plano, tolera até 15s de silêncio transitório do Bluetooth
        // Limiar de tolerância de ausência de resposta OBD2: ampliado para 25 segundos
        // Garante que paradas temporárias de trânsito ou trocas de antena de rádio não quebrem a corrida ativa
        const limiteSemRespostaMs = emSegundoPlano ? 25000 : 15000;
        const rpmReal = tempoSemRespostaObdMs > limiteSemRespostaMs ? 0 : Number(telemetriaAoVivo.rpm || obdData.rpm || 0);

        // Velocidade atual do veículo (combinação OBD2 e GPS para zero falso positivo)
        const velObd = Number(telemetriaAoVivo.velocidade || obdData.velocidade || 0);
        const velGps = Number(velocidade || 0);
        const velAtualNum = Math.max(velObd, velGps);

        // Critério estrito de parada absoluta: velocidade residual < 1.0 km/h (despreza ruído de GPS)
        const veiculoParadoEstrito = velAtualNum < 1.0;

        // Status de conectividade OBD
        const obdDesconectado = !obdBluetoothService.isConnectedDevice() && telemetriaAoVivo.status !== 'conectado_bluetooth';
        const motorComprovadamenteLigado = rpmReal >= 300;

        // DISTINÇÃO CRÍTICA: Perda de conexão / zona de sombra vs Motor Efetivamente Desligado
        // A perda de conectividade com a internet/Supabase (navigator.onLine === false ou zona cega)
        // NUNCA deve acionar o encerramento da corrida. O app continua acumulando pontos no SQLite/IndexedDB.
        const estaSemConexaoInternet = typeof navigator !== 'undefined' && !navigator.onLine;

        // Se o veículo estiver em deslocamento (>= 2.0 km/h) ou com RPM > 0, o motor NUNCA é considerado desligado,
        // garantindo que métricas de odômetro e consumo continuem acumulando perfeitamente.
        const emDeslocamentoReal = velAtualNum >= 2.0;

        // A detecção centralizada de corte de ignição e encerramento automático é gerenciada
        // exclusivamente pelo hook verificarEstadoIgnicao (fonte única e rápida).
        // Aqui apenas atualizamos status para Modo A (tolerância configurada) caso aplicável.

        // Exige ciclos consecutivos com RPM zero e parado antes de disparar o timer de corte
        if (rpmReal === 0 && veiculoParadoEstrito) {
          ciclosRpmZeroConsecutivosRef.current += 1;
        } else {
          ciclosRpmZeroConsecutivosRef.current = 0;
        }

        // Ciclos consecutivos confirmam pré-condição de motor em repouso (>= 4 ciclos de 1.5s = ~6s, imune a microquedas)
        const corteIgnicaoConfirmado = ciclosRpmZeroConsecutivosRef.current >= 4;
        const veiculoUsaObdSync = Boolean(
          veiculoAtivoRef.current?.tipo_fonte_rastreamento === 'obd_bluetooth' ||
          veiculoAtivoRef.current?.tipo_fonte_rastreamento === 'obd2' ||
          veiculoAtivoRef.current?.tipo_fonte_rastreamento === 'hibrido' ||
          (veiculoAtivoRef.current as any)?.leitor_obd_id ||
          (veiculoAtivoRef.current as any)?.id_obd
        );
        const contextoObdSync = !obdDesconectado || teveLeituraObdNaSessaoRef.current || veiculoUsaObdSync || telemetriaAoVivo.ignicao === false;

        // O motor é considerado desligado sem depender apenas de queda de tensão < 13.0V:
        // ignicao === false, queda consistente de RPM=0 parado, ou perda prolongada de resposta OBD2 (>= 10s).
        const motorDesligado = contextoObdSync && !emDeslocamentoReal && veiculoParadoEstrito && !motorComprovadamenteLigado && (
          telemetriaAoVivo.ignicao === false ||
          (corteIgnicaoConfirmado && rpmReal === 0) ||
          (obdDesconectado && tempoSemRespostaObdMs >= 10000)
        );

        // Se estiver offline/sem internet mas com sessão ativa, garante que o timer de corte NÃO dispare se houver motor ligado
        if (estaSemConexaoInternet && (emDeslocamentoReal || motorComprovadamenteLigado)) {
          inicioCorteIgnicaoRef.current = null;
        }

        // Se estiver em segundo plano sem confirmação explícita de ignicao === false, não interrompe a sessão
        if (emSegundoPlano && telemetriaAoVivo.ignicao !== false) {
          inicioCorteIgnicaoRef.current = null;
        }

        // =========================================================================
        // MÁQUINA DE ESTADOS: MODO B (Gatilho centralizado em verificarEstadoIgnicao) vs MODO A (PARADAS UNIFICADAS)
        // =========================================================================
        if (sessaoAtiva && motorDesligado) {
          if (modoEncerramento === 'MODO_B_IMEDIATO' || tempoToleranciaMinutos === 0) {
            // No Modo B imediato, o encerramento rápido e exclusivo é processado pelo gatilho centralizado verificarEstadoIgnicao.
          } else {
            // =====================================================================
            // MODO A: Rota Unificada (Agrupa paradas rápidas no mesmo Dossiê)
            // =====================================================================
            if (!motorDesligadoCorteRef.current) {
              motorDesligadoCorteRef.current = true;
              setMotorDesligadoUi(true);
              zerarIndicadoresTelemetriaUi();
            }
            if (!inicioRepousoRef.current) {
              inicioRepousoRef.current = Date.now();
              console.log(`[Modo A - Parada Temporária] Motor desligado confirmado. Tolerância iniciada: ${tempoToleranciaMinutos} minutos.`);
              emParadaTemporariaModoARef.current = true;

              // Atualiza status do veículo como 'parado_ligado' mantendo em_viagem e condutor vinculado
              if (veiculoAtivo) {
                setVeiculoAtivo(prev => prev ? {
                  ...prev,
                  status_operacional: 'parado_ligado',
                  ultima_ignicao: 0,
                  ultimo_rpm: 0
                } : null);

                supabaseApi.atualizarStatusVeiculo(veiculoAtivo.id, {
                  status_operacional: 'parado_ligado',
                  ultima_ignicao: 0,
                  ultimo_rpm: 0,
                  ultima_atualizacao: new Date().toISOString()
                }).catch(() => {});
              }
            }

            const minutosRepouso = (Date.now() - inicioRepousoRef.current) / 60000;
            if (minutosRepouso >= tempoToleranciaMinutos && !encerrandoRef.current) {
              console.log(`[Modo A - Tolerância Expirada] Tempo de parada (${tempoToleranciaMinutos} min) esgotado sem religamento. Encerrando sessão...`);
              motorDesligadoCorteRef.current = true;
              setMotorDesligadoUi(true);
              encerrandoRef.current = true;
              emParadaTemporariaModoARef.current = false;

              processarEncerramentoAutomaticoRef.current(String(sessaoAtiva.id), {
                sessaoSnapshot: sessaoAtivaRef.current || sessaoAtiva,
                veiculoSnapshot: veiculoAtivoRef.current || veiculoAtivo,
                motivoToast: 'Corrida e Turno encerrados automaticamente por tempo limite de parada (Modo A).'
              }).catch((err) => {
                console.error('[Modo A] Falha ao encerrar turno após tolerância:', err);
                encerrandoRef.current = false;
              });
              return;
            }
          }
        } else if (sessaoAtiva && (motorComprovadamenteLigado || emDeslocamentoReal)) {
          // Apenas quando o motor efetivamente religar/rodar cancela temporizadores de parada
          inicioCorteIgnicaoRef.current = null;
          if (motorDesligadoCorteRef.current) {
            motorDesligadoCorteRef.current = false;
            setMotorDesligadoUi(false);
          }
          if (inicioRepousoRef.current || emParadaTemporariaModoARef.current) {
            console.log('[Modo A - Retomada] Motor religado! Retomando sessão unificada corrente.');
            inicioRepousoRef.current = null;
            emParadaTemporariaModoARef.current = false;
          }
        }

        // =========================================================================
        // GATILHO DE SEGURANÇA: Inatividade Absoluta Estacionado (30 minutos a 0 km/h)
        // =========================================================================
        const pontoAtualRef = ultimaPosicaoGravadaRef.current;
        if (velAtualNum < 0.5) {
          let semDeslocamento = true;
          if (ultimaPosicaoWatchdogRef.current && pontoAtualRef) {
            const deslocamentoM = calcularDistanciaMetros(
              ultimaPosicaoWatchdogRef.current.lat,
              ultimaPosicaoWatchdogRef.current.lng,
              pontoAtualRef.lat,
              pontoAtualRef.lng
            );
            if (deslocamentoM > 20) {
              semDeslocamento = false;
              ultimaPosicaoWatchdogRef.current = { lat: pontoAtualRef.lat, lng: pontoAtualRef.lng };
              inicioInatividadeParadoRef.current = Date.now();
            }
          } else if (pontoAtualRef) {
            ultimaPosicaoWatchdogRef.current = { lat: pontoAtualRef.lat, lng: pontoAtualRef.lng };
          }

          if (semDeslocamento) {
            if (!inicioInatividadeParadoRef.current) {
              inicioInatividadeParadoRef.current = Date.now();
            }
            const segInatividade = (Date.now() - inicioInatividadeParadoRef.current) / 1000;
            // Tolerância máxima de segurança de inatividade: 30 minutos (1800s) para não fechar paradas legítimas
            if (segInatividade >= 1800 && !encerrandoRef.current) {
              console.log('[Watchdog Inatividade] Veículo estático por mais de 30 minutos contínuos. Encerrando sessão...');
              encerrandoRef.current = true;
              audioFeedback.tocarFimCorrida();
              gerenciarNotificacaoPersistente(false);
              handleEncerrarTurno(true, false).catch((err) => {
                console.error('[Watchdog Inatividade] Falha ao auto-encerrar:', err);
                encerrandoRef.current = false;
              });
              return;
            }
          }
        } else {
          inicioInatividadeParadoRef.current = null;
          if (pontoAtualRef) {
            ultimaPosicaoWatchdogRef.current = { lat: pontoAtualRef.lat, lng: pontoAtualRef.lng };
          }
        }
      }
    }, 1500);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      clearInterval(syncInterval);
      // ATENÇÃO: NÃO chamar liberarWakeLock() aqui! Esse cleanup de useEffect dispara em qualquer
      // re-render de estado, pausa temporária ou mudança de visibilidade de tela (SCREEN_OFF),
      // o que enviava STOP_SERVICE prematuro e derrubava o TrackingForegroundService com a tela bloqueada.
    };
  // Manter dependências essenciais estáveis
  }, [sessaoAtiva?.id, tempoLimiteParadaMinutos]);

  // Limpeza de scanner ao desmontar
  useEffect(() => {
    return () => {
      if (html5QrCodeRef.current && html5QrCodeRef.current.isScanning) {
        html5QrCodeRef.current.stop().then(() => html5QrCodeRef.current?.clear()).catch(() => {});
      }
    };
  }, []);

  // Handler de disparo do prompt nativo de instalação PWA
  const handleInstalarPwa = async () => {
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          setDeferredPrompt(null);
        }
        return;
      } catch (e) {
        console.warn('Falha no prompt nativo:', e);
      }
    }
    setModalInstrucoesInstalacao(true);
  };

  // Handler de Logout / Trocar Crachá
  const handleLogout = () => {
    if (sessaoAtiva && sessaoAtiva.status === 'ativo') {
      alert('Você possui uma sessão ativa com viatura. É necessário encerrar o turno antes de sair.');
      return;
    }
    localStorage.removeItem(CONDUTOR_AUTH_KEY);
    localStorage.removeItem('frotas360_driver_session');
    localStorage.removeItem('frotas360_condutor_tenant_id');
    gpsTrackerService.stopTracking();
    setMotorista(null);
    setSessaoAtiva(null);
    setVeiculoAtivo(null);
    setVeiculosDisponiveis([]);
    setOrigemViaturas('nenhuma');
    setDiagnosticoViaturasErro(null);
  };

  // Câmera Scanner QR Code para Crachá do Motorista OU Adesivo da Viatura (?veiculo_id= / UUID / Placa)
  const abrirScanner = (modo: 'cracha' | 'viatura' = 'cracha') => {
    setModoScanner(modo);
    setCameraAberta(true);
    setErroScanner(null);

    setTimeout(async () => {
      try {
        const qrContainer = document.getElementById('qr-reader-container');
        if (!qrContainer) return;

        if (html5QrCodeRef.current && html5QrCodeRef.current.isScanning) {
          try {
            await html5QrCodeRef.current.stop();
            html5QrCodeRef.current.clear();
          } catch {}
        }

        const scanner = new Html5Qrcode('qr-reader-container');
        html5QrCodeRef.current = scanner;

        await scanner.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            qrbox: { width: 260, height: 260 }
          },
          (decodedText) => {
            handleQrCodeLido(decodedText, modo);
          },
          () => {}
        );
      } catch (err: any) {
        console.warn('Erro ao inicializar câmera:', err);
        setErroScanner('Acesso à câmera negado ou indisponível. Verifique a permissão de câmera ou use a seleção manual.');
      }
    }, 250);
  };

  const abrirSelecaoManual = () => {
    setSelecaoManualAberta(true);
    carregarViaturasDoCondutor(motorista).catch(() => {});
  };

  const fecharScanner = async () => {
    if (html5QrCodeRef.current && html5QrCodeRef.current.isScanning) {
      try {
        await html5QrCodeRef.current.stop();
        html5QrCodeRef.current.clear();
      } catch (e) {}
    }
    setCameraAberta(false);
    setErroScanner(null);
  };

  // Processamento do QR Code lido (Crachá/Token do Condutor OU Adesivo de Viatura com ?veiculo_id= / UUID)
  const handleQrCodeLido = async (conteudoLido: string, modoAtual?: 'cracha' | 'viatura') => {
    await fecharScanner();
    const textoLimpo = (conteudoLido || '').trim();
    if (!textoLimpo) return;

    const ehQrDeViatura =
      modoAtual === 'viatura' ||
      (Boolean(motorista) && /veiculo_id=|veicId=/i.test(textoLimpo));

    if (ehQrDeViatura) {
      try {
        const identificador = extrairVeiculoIdQrCode(textoLimpo);
        console.log('[PainelCondutorNativo] QR Code de viatura lido:', identificador);

        if (!identificador) {
          alert('QR Code da viatura inválido. Tente novamente ou selecione a viatura manualmente.');
          return;
        }

        const procurarNaLista = (lista: Veiculo[]): Veiculo | undefined =>
          lista.find(
            v =>
              String(v.id).toLowerCase() === identificador.toLowerCase() ||
              String(v.placa || '').replace(/[^A-Z0-9]/gi, '').toUpperCase() ===
                identificador.replace(/[^A-Z0-9]/gi, '').toUpperCase()
          );

        let viatEncontrada = procurarNaLista(veiculosDisponiveis);

        // 1. Recarrega do Supabase + cache SQLite caso ainda não esteja em memória
        if (!viatEncontrada) {
          const atualizadas = await carregarViaturasDoCondutor(motorista);
          viatEncontrada = procurarNaLista(atualizadas);
        }

        // 2. Consulta direta por ID no Supabase caso o QR contenha o UUID exato
        if (!viatEncontrada && supabase) {
          try {
            const { data: vRow } = await supabase
              .from('veiculos')
              .select('*')
              .eq('id', identificador)
              .limit(1)
              .maybeSingle();
            if (vRow && vRow.id) {
              viatEncontrada = {
                id: vRow.id,
                tenant_id: vRow.tenant_id || motorista?.tenant_id || getTenantAtivoConsistente(),
                dispositivo_id: vRow.dispositivo_id || null,
                motorista_id: vRow.motorista_id || vRow.motorista_padrao_id || null,
                departamento_id: vRow.departamento_id || null,
                placa: String(vRow.placa || '').toUpperCase(),
                marca: vRow.marca || '',
                modelo: vRow.modelo || '',
                ano: Number(vRow.ano || vRow.ano_fabricacao) || 2024,
                cor: vRow.cor || 'Branco',
                chassi: vRow.chassi || '',
                renavam: vRow.renavam || '',
                tipo_combustivel: vRow.tipo_combustivel || 'Diesel S10',
                odometro_km: Number(vRow.odometro_km || vRow.odometro_atual_km || vRow.hodometro_atual) || 0,
                horimetro_horas: Number(vRow.horimetro_horas || vRow.horimetro_atual) || 0,
                status_operacional: (vRow.status_operacional || 'desligado') as any,
                ultima_latitude: Number(vRow.ultima_latitude) || 0,
                ultima_longitude: Number(vRow.ultima_longitude) || 0,
                ultima_velocidade: Number(vRow.ultima_velocidade) || 0,
                ultimo_rumo: Number(vRow.ultimo_rumo) || 0,
                ultima_ignicao: vRow.ultima_ignicao ? 1 : 0,
                ultima_atualizacao: vRow.ultima_atualizacao || 'Agora',
                tipo_fonte_rastreamento: (vRow.modalidade_rastreamento || vRow.tipo_fonte_rastreamento || 'obd_bluetooth') as any,
                nome_bluetooth: vRow.bluetooth_nome_dispositivo || 'OBDII',
                bluetooth_nome_dispositivo: vRow.bluetooth_nome_dispositivo || 'OBDII'
              };
              sqliteStorage.salvarVeiculoCache(viatEncontrada).catch(() => {});
            }
          } catch (errQrSb) {
            console.warn('[PainelCondutorNativo] Consulta direta de viatura por QR falhou (offline):', errQrSb);
          }
        }

        // 3. Fallback offline direto no SQLite local (veiculos_cache)
        if (!viatEncontrada) {
          try {
            await sqliteStorage.init().catch(() => false);
            if (sqliteStorage.isAvailable()) {
              const cacheSqlite = await sqliteStorage.obterVeiculosCache();
              viatEncontrada = procurarNaLista(cacheSqlite);
            }
          } catch {}
        }

        if (viatEncontrada) {
          try { audioFeedback.tocarInicioCorrida(); } catch {}
          await assumirViaturaOperacional(viatEncontrada);
        } else {
          alert(`Viatura "${identificador}" não localizada no cadastro ou cache local. Selecione na lista manual.`);
          abrirSelecaoManual();
        }
      } catch (errQrViat) {
        console.error('[PainelCondutorNativo] Erro ao processar QR Code da viatura:', errQrViat);
        alert('Não foi possível ler a viatura pelo QR Code. Você pode selecionar manualmente.');
        abrirSelecaoManual();
      }
      return;
    }

    try {
      const tokenExtraido = extrairIdentificadorQrCode(textoLimpo) || extrairTokenCracha(textoLimpo);
      console.log('[PainelCondutorNativo] Token extraído do crachá:', tokenExtraido);

      if (tokenExtraido) {
        setCarregandoAuth(true);
        try {
          const mot = await supabaseApi.buscarMotoristaPorToken(tokenExtraido);
          if (mot) {
            localStorage.setItem('frotas360_condutor_token', tokenExtraido);
            localStorage.setItem(CONDUTOR_AUTH_KEY, JSON.stringify(mot));
            if (mot.tenant_id) {
              localStorage.setItem('frotas360_condutor_tenant_id', String(mot.tenant_id));
              localStorage.setItem('frotas360_tenant_ativo_id', String(mot.tenant_id));
            }
            window.history.replaceState({}, document.title, window.location.pathname);
            setMotorista(mot);

            const veicsCarregados = await carregarViaturasDoCondutor(mot, mot.tenant_id);

            const sessao = await supabaseApi.getSessaoAtivaMotorista(mot.id).catch(() => null);
            if (sessao && sessao.status === 'ativo') {
              setSessaoAtiva(sessao);
              sessaoAtivaRef.current = sessao;
              setOrigemTexto(sessao.origem_nome || 'Origem Registrada');
              const v = veicsCarregados.find(ve => String(ve.id) === String(sessao.veiculo_id));
              if (v) {
                setVeiculoAtivo(v);
                veiculoAtivoRef.current = v;
              }
            }
            return;
          } else {
            alert(`Token "${tokenExtraido}" não foi localizado ou motorista inativo.`);
          }
        } catch (e) {
          console.error('[PainelCondutorNativo] Erro ao buscar motorista por token:', e);
          alert('Erro ao validar token do motorista.');
        } finally {
          setCarregandoAuth(false);
        }
      } else {
        alert('Código de crachá inválido.');
      }
    } catch (err) {
      console.error('Erro ao processar QR Code do crachá:', err);
    }
  };

  // VINCULAÇÃO E INÍCIO DO TURNO (ESTADO A -> ESTADO B) COM REGRAS DE NÃO DUPLICIDADE
  const assumirViaturaOperacional = async (veiculo: Veiculo) => {
    if (!motorista) return;

    // REGRA DE NÃO DUPLICIDADE 1: Se o condutor tentar assumir outro carro sem fechar a sessão ativa
    if (sessaoAtiva && sessaoAtiva.status === 'ativo') {
      alert(`Você já possui um turno ativo com a viatura ${veiculoAtivo?.placa || ''}. Encerre o turno atual antes de assumir outro veículo.`);
      return;
    }

    // REGRA DE NÃO DUPLICIDADE 2: Se a viatura lida já estiver com sessão ativa de outro condutor
    try {
      const sessaoExistente = await supabaseApi.getSessaoAtivaVeiculo(veiculo.id);
      if (sessaoExistente && sessaoExistente.status === 'ativo' && String(sessaoExistente.motorista_id) !== String(motorista.id)) {
        const horaInicio = sessaoExistente.iniciado_em
          ? new Date(sessaoExistente.iniciado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
          : 'horário recente';
        const nomeCondutor = veiculo.motorista_ativo_nome || (sessaoExistente as any).motorista_nome || 'Outro Condutor';
        const orgao = veiculo.departamento?.nome || veiculo.departamento?.sigla || activeTenant?.nome_fantasia || 'Órgão Operacional';

        setModalAvisoOcupado({
          veiculo,
          motoristaNome: nomeCondutor,
          orgao,
          horaInicio
        });
        return;
      }
    } catch (checkErr: any) {
      if (checkErr?.message && checkErr.message.includes('já está em trânsito com')) {
        setModalAvisoOcupado({
          veiculo,
          motoristaNome: veiculo.motorista_ativo_nome || 'Condutor Designado',
          orgao: veiculo.departamento?.sigla || 'Órgão Operacional',
          horaInicio: 'horário recente'
        });
        return;
      }
      console.warn('Aviso ao verificar duplicidade de viatura:', checkErr);
    }

    try {
      setIniciandoTurno(true);

      // 1. Obtém coordenadas GPS do dispositivo com tolerância e fallback robusto
      let lat: number;
      let lng: number;
      let velKmH = 0;
      let heading = 0;

      try {
        const capturarPosicao = (timeoutMs: number, maxAgeMs: number, highAcc: boolean) => {
          return new Promise<GeolocationPosition>((resolve, reject) => {
            if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
              navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: highAcc,
                timeout: timeoutMs,
                maximumAge: maxAgeMs
              });
            } else {
              reject(new Error('Geolocalização não é suportada neste aparelho.'));
            }
          });
        };

        let pos: GeolocationPosition;
        try {
          // Tentativa primária: alta precisão com timeout ágil de 6 segundos
          pos = await capturarPosicao(6000, 5000, true);
        } catch (primeiroErro) {
          console.warn('[CondutorPWA] Primeira tentativa de GPS timeout/erro. Tentando fallback com cache aceitável:', primeiroErro);
          // Tentativa secundária: aceita cache recente de até 30s ou precisão padrão para não travar abertura do turno
          pos = await capturarPosicao(4000, 30000, false);
        }

        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
        velKmH = pos.coords.speed ? Math.round(pos.coords.speed * 3.6) : 0;
        heading = pos.coords.heading || 0;
      } catch (gpsErr: any) {
        // Usa última coordenada conhecida da viatura ou 0,0 em ambiente coberto para não bloquear a abertura do cockpit
        console.warn('[CondutorPWA] GPS momentaneamente indisponível na abertura do turno (seguirá atualizando ao vivo):', gpsErr);
        lat = Number(veiculo.ultima_latitude) || 0;
        lng = Number(veiculo.ultima_longitude) || 0;
      }

      // 2. Geocodificação reversa resiliente (com timeout curto para nunca travar offline)
      let enderecoOrigem = 'Localização em aquisição';
      if (lat !== 0 || lng !== 0) {
        try {
          enderecoOrigem = await Promise.race<string>([
            obterEnderecoReverso(lat, lng),
            new Promise<string>((resolve) => setTimeout(() => resolve('Origem Registrada'), 3000))
          ]);
        } catch {
          enderecoOrigem = 'Origem Registrada';
        }
      }
      setOrigemTexto(enderecoOrigem);

      // 3. Registra a sessão com blindagem offline-first (SQLite + Supabase)
      const sessaoId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `sess-${Date.now()}`;
      const tenantSessao = getTenantAtivoConsistente(motorista.tenant_id || veiculo.tenant_id || activeTenant?.id);
      const novaSessao: SessaoViatura = {
        id: sessaoId,
        tenant_id: tenantSessao,
        veiculo_id: veiculo.id,
        motorista_id: motorista.id,
        iniciado_em: new Date().toISOString(),
        status: 'ativo',
        origem_rastreamento: veiculo.tipo_fonte_rastreamento === 'obd_bluetooth' ? 'obd_bluetooth' : 'celular',
        origem_nome: enderecoOrigem,
        origem_lat: lat,
        origem_lng: lng,
        km_inicial: veiculo.odometro_km || 0,
        device_uuid: gpsTrackerService.getState().deviceUuid || 'app-apk-nativo',
        criado_em: new Date().toISOString()
      };

      try {
        await iniciarSessaoSupabase({
          sessaoId: novaSessao.id,
          veiculoId: veiculo.id,
          motoristaId: motorista.id,
          tenantId: tenantSessao,
          hodometroInicial: veiculo.odometro_km || 0,
          deviceUuid: novaSessao.device_uuid || undefined,
          origemNome: enderecoOrigem,
          origemLat: lat,
          origemLng: lng
        });
      } catch (errInit) {
        console.warn('[CondutorPWA] Falha não-bloqueante ao iniciar sessão online no Supabase (seguindo via SQLite):', errInit);
      }

      try {
        await supabaseApi.iniciarSessaoViatura(novaSessao);
      } catch (errSessApi) {
        console.warn('[CondutorPWA] Falha não-bloqueante em iniciarSessaoViatura (modo offline):', errSessApi);
      }

      try {
        await supabaseApi.assumirViatura(veiculo.id, motorista.id, motorista.nome, novaSessao.device_uuid || 'app-apk-nativo');
      } catch (errAssumir: any) {
        if (errAssumir?.message && errAssumir.message.includes('já está em trânsito com')) {
          throw errAssumir;
        }
        console.warn('[CondutorPWA] Falha não-bloqueante em assumirViatura online (seguindo via SQLite):', errAssumir);
      }

      // 3.1 Blindagem Offline-First: Persistência local no SQLite nativo (fila de eventos e sessões)
      await telemetriaQueue.enfileirarEventoSessao({
        tipo: 'INICIO_SESSAO',
        sessao: {
          id: String(novaSessao.id),
          veiculo_id: novaSessao.veiculo_id,
          motorista_id: novaSessao.motorista_id,
          tenant_id: novaSessao.tenant_id,
          iniciada_em: novaSessao.iniciado_em,
          odometro_inicial: Number(novaSessao.km_inicial || 0),
          status: 'EM_ANDAMENTO'
        }
      }).catch((errSessQueue) => {
        console.warn('[CondutorPWA] Erro não-bloqueante ao enfileirar INICIO_SESSAO:', errSessQueue);
      });

      // Sincronização imediata na tabela 'veiculos' (não-bloqueante em caso de offline)
      try {
        await supabaseApi.atualizarStatusVeiculo(veiculo.id, {
          status_operacional: 'em_transito',
          motorista_id: motorista.id,
          ultima_ignicao: 1,
          ultima_latitude: lat,
          ultima_longitude: lng,
          ultima_velocidade: 0,
          ultima_atualizacao: new Date().toISOString()
        });
      } catch (errStatus) {
        console.warn('[CondutorPWA] Falha não-bloqueante ao atualizar status online da viatura:', errStatus);
      }

      const velMinimaVeiculo = veiculo.velocidade_minima_rastreio 
        || Number(typeof localStorage !== 'undefined' ? localStorage.getItem(`frotas360_vel_min_${veiculo.id}`) : null) 
        || 2.0;

      // Reset atômico de variáveis locais de corrida para iniciar rigorosamente em 0 metros (sem salto frio de GPS)
      inicioSessaoTimeRef.current = Date.now();
      obdBluetoothService.resetOdometria();
      resetarWatchdogIgnicao();
      distanciaGpsMetrosRef.current = 0;
      distanciaObdMetrosRef.current = 0;
      setDistanciaTotal(0);
      distanciaTotalRef.current = 0;
      litrosConsumidosSessaoRef.current = 0;
      ultimoConsumoTimestampRef.current = Date.now();
      setTempoParado(0);
      setDuracaoTurno('00:00:00');
      setCoordenadasTrajeto((lat !== 0 || lng !== 0) ? [[lat, lng]] : []);
      setVelocidade(0);

      picoTempRef.current = null;
      picoRpmRef.current = null;
      minTensaoRef.current = null;
      amostrasConsumoRef.current = [];
      picoVelocidadeRef.current = 0;

      // IMPORTANTE: NÃO semeia ultimaPosicaoOdometroRef nem ultimoPontoCalculoVelRef com fix frio/fallback!
      // O primeiro ponto de odometria só será ancorado ao receber fix GPS fresco e preciso (<= 25m) em watchPosition.
      ultimaPosicaoGravadaRef.current = null;
      ultimaPosicaoOdometroRef.current = null;
      ultimoPontoCalculoVelRef.current = null;
      ultimaCoordenadaHaversineRef.current = null;
      ultimaGravacaoHistoricoTimeRef.current = Date.now();
      ultimoEnvioTelemetriaTimeRef.current = Date.now();
      ultimoHeadingGravadoRef.current = heading || 0;
      ultimaVelocidadeRef.current = 0;
      velocidadeRef.current = 0;

      // Atualiza telemetria inicial da viatura (não-bloqueante offline)
      const odoInicial = Number(veiculo.odometro_km) || 0;
      try {
        await supabaseApi.enviarTelemetriaPosicao({
          veiculo_id: veiculo.id,
          dispositivo_id: String(veiculo.dispositivo_id || novaSessao.device_uuid || 'app-apk-nativo'),
          device_uuid: String(novaSessao.device_uuid || 'app-apk-nativo'),
          tenant_id: tenantSessao,
          motorista_id: motorista.id,
          sessao_id: novaSessao.id,
          latitude: lat,
          longitude: lng,
          velocidade: 0,
          rumo: heading || 0,
          ignicao: 1,
          odometro_km: odoInicial,
          distancia_percorrida_m: 0,
          status_operacional: 'parado_ligado',
          gravar_historico: (lat !== 0 || lng !== 0)
        });
      } catch (errPosInit) {
        console.warn('[CondutorPWA] Falha não-bloqueante no envio de posição inicial (mantido na fila SQLite):', errPosInit);
      }

      const macObdConectadoAgora = normalizarMacBluetooth(
        macPendenteVinculo || obdBluetoothService.getConnectedMac() || obdData.dispositivoMac
      );
      setMacPendenteVinculo(null);
      ultimoMacModalAbertoRef.current = '';
      const veiculoCockpit: Veiculo = {
        ...veiculo,
        obd_mac_bluetooth: veiculo.obd_mac_bluetooth || macObdConectadoAgora || null,
        bluetooth_mac_dispositivo: veiculo.bluetooth_mac_dispositivo || macObdConectadoAgora || null,
        ultima_latitude: lat,
        ultima_longitude: lng,
        ultima_velocidade: velKmH,
        ultimo_rumo: heading,
        status_operacional: velKmH >= velMinimaVeiculo ? 'em_transito' : 'parado_ligado'
      };

      // Transição imediata para o cockpit de telemetria (ESTADO B)
      setSelecaoManualAberta(false);
      setSessaoAtiva(novaSessao);
      sessaoAtivaRef.current = novaSessao;
      motorDesligadoCorteRef.current = false;
      setMotorDesligadoUi(false);
      inicioCorteIgnicaoRef.current = null;
      inicioRepousoRef.current = null;
      ciclosRpmZeroConsecutivosRef.current = 0;
      ciclosSemMotorIgnicaoRef.current = 0;
      setVeiculoAtivo(veiculoCockpit);
      veiculoAtivoRef.current = veiculoCockpit;

      // Se já houver um OBD2 conectado, vincula automaticamente seu MAC a esta viatura no Supabase + SQLite
      if (macObdConectadoAgora) {
        vincularMacConectadoNaViatura(veiculo, macObdConectadoAgora).catch(() => {});
      }

      // 4. Inicia estado de telemetria/OBD2 no gpsTrackerService sem persistência paralela em historico_posicoes
      // (a gravação TRACKING_BATCH é centralizada exclusivamente no buffer consolidado de PainelCondutorNativo)
      await gpsTrackerService.startTracking(veiculo.id, {
        motoristaId: motorista.id,
        motoristaNome: motorista.nome,
        sessaoId: novaSessao.id,
        tenantId: tenantSessao,
        deviceUuid: novaSessao.device_uuid || 'app-apk-nativo',
        tipoFonte: veiculo.tipo_fonte_rastreamento === 'obd_bluetooth' ? 'obd_bluetooth' : 'celular',
        nomeBluetooth: veiculo.nome_bluetooth || 'OBDII',
        velocidadeMinima: velMinimaVeiculo,
        desativarPersistenciaHistorico: true
      }).catch((errTrack) => {
        console.warn('[CondutorPWA] Aviso ao iniciar gpsTrackerService:', errTrack);
      });

      // Ativa Keep-Screen-On e TrackingForegroundService nativo imediatamente com o odômetro base da viatura e distância zerada (0 m)
      await telemetriaService.ativarWakeLock({
        veiculoId: veiculo.id,
        sessaoId: novaSessao.id,
        tenantId: tenantSessao,
        odometroBaseKm: odoInicial
      }).catch(() => {});
      await solicitarWakeLock().catch(() => {});
      gerenciarNotificacaoPersistente(true, veiculo.placa);

      // Se a viatura utilizar OBD2 Bluetooth, prioriza conexão direta pelo MAC cadastrado e depois reconexão silenciosa
      if (veiculo.tipo_fonte_rastreamento === 'obd_bluetooth') {
        try {
          const macVeiculo = normalizarMacBluetooth(
            veiculo.obd_mac_bluetooth ||
              veiculo.bluetooth_mac_dispositivo ||
              veiculo.dispositivo?.mac_bluetooth ||
              veiculo.dispositivo?.identificador_hardware
          );
          let reconectado = false;
          if (macVeiculo) {
            reconectado = await obdBluetoothService.conectarPorMac(
              macVeiculo,
              veiculo.nome_bluetooth || veiculo.bluetooth_nome_dispositivo || 'OBDII'
            );
          }
          if (!reconectado) {
            reconectado = await obdBluetoothService.tentarReconexaoSilenciosa();
          }
          if (!reconectado) {
            // Se ainda não houver autorização prévia pelo admin, tenta conexão com gesture do clique
            await obdBluetoothService.conectar();
          }
          // Após conectar ao OBD2, vincula automaticamente o MAC se a viatura ainda não possuía esse MAC salvo
          const macPosConexao = obdBluetoothService.getConnectedMac();
          if (macPosConexao) {
            vincularMacConectadoNaViatura(veiculo, macPosConexao).catch(() => {});
          }
        } catch (err: any) {
          if (err?.name !== 'NotFoundError' && err?.name !== 'SecurityError') {
            console.warn('[OBD Bluetooth] Erro:', err);
          }
        }
      }
    } catch (err: any) {
      console.error('[CondutorPWA] Erro ao assumir viatura:', err);
      if (err?.message && err.message.includes('já está em trânsito com')) {
        setModalAvisoOcupado({
          veiculo,
          motoristaNome: veiculo.motorista_ativo_nome || 'Condutor Designado',
          orgao: veiculo.departamento?.sigla || activeTenant?.nome_fantasia || 'Órgão Operacional',
          horaInicio: 'horário recente'
        });
      } else {
        alert(`Falha ao iniciar turno: ${err?.message || err}`);
      }
    } finally {
      setIniciandoTurno(false);
    }
  };

  // ENCERRAMENTO DO TURNO (ESTADO B -> ESTADO A)
  const handleEncerrarTurno = async (
    silencioso: boolean = false, 
    deslogarCondutor: boolean = false,
    sessaoIdExplicit?: string | number | null,
    veiculoExplicit?: Veiculo | null,
    sessaoExplicit?: SessaoViatura | null,
    distanciasSnapshotExplicit?: { distTotalKm: number; distGpsM: number; distObdM: number }
  ) => {
    const veiculoAlvo = veiculoExplicit || veiculoAtivo || veiculoAtivoRef.current;
    if (!veiculoAlvo) return;

    const sessaoReferencia = sessaoExplicit || sessaoAtiva || sessaoAtivaRef.current;
    const sessaoIdAtual = sessaoIdExplicit || sessaoReferencia?.id || null;
    const veiculoIdAtual = veiculoAlvo.id;
    const motoristaIdAtual = motorista?.id;

    // Consulta o snapshot consolidado do serviço nativo Android ANTES do reset para não perder km de tela bloqueada
    let nativeSnapEncerramento: any = null;
    try {
      if (typeof window !== 'undefined' && typeof (window as any).NativeForegroundService?.getTelemetrySnapshot === 'function') {
        const rawSnapEnc = (window as any).NativeForegroundService.getTelemetrySnapshot();
        if (rawSnapEnc) {
          nativeSnapEncerramento = typeof rawSnapEnc === 'string' ? JSON.parse(rawSnapEnc) : rawSnapEnc;
        }
      }
    } catch {}

    const distNativaSnapM = Number(nativeSnapEncerramento?.distancia_m || 0);
    const distNativaSnapKm = distNativaSnapM > 0 ? +(distNativaSnapM / 1000).toFixed(2) : 0;

    // Snapshot das distâncias acumuladas no turno ANTES do reset atômico (prioriza snapshot explícito + nativo + refs)
    const distTotalSnapshotKm = +(Math.max(
      distanciasSnapshotExplicit?.distTotalKm || 0,
      distanciaTotalRef.current || 0,
      distanciaTotal || 0,
      distNativaSnapKm
    )).toFixed(2);
    const distGpsSnapshotM = Math.round(Math.max(
      distanciasSnapshotExplicit?.distGpsM || 0,
      distanciaGpsMetrosRef.current || 0,
      distNativaSnapM,
      distTotalSnapshotKm * 1000
    ));
    const distObdSnapshotM = Math.round(Math.max(
      distanciasSnapshotExplicit?.distObdM || 0,
      obdBluetoothService.getDistanciaAcumuladaMetros() || 0,
      distanciaObdMetrosRef.current || 0
    ));

    // Preserva últimas leituras reais de ECU/OBD2 antes de limpar os estados visuais
    const obdUltSnapshot = { ...obdDataRef.current };

    // Registra timestamp do encerramento para acionar o cooldown
    ultimoEncerramentoRef.current = Date.now();

    // Regra "Dorme Tudo": Reseta imediatamente contadores visuais na interface
    setVelocidade(0);
    setDistanciaTotal(0);
    distanciaTotalRef.current = 0;
    distanciaGpsMetrosRef.current = 0;
    distanciaObdMetrosRef.current = 0;
    setTempoParado(0);
    setDuracaoTurno('00:00:00');
    setCoordenadasTrajeto([]);
    setObdData({
      rpm: 0,
      velocidade: 0,
      temperaturaMotor: 0,
      tensaoBateria: 0.0,
      maf: 0,
      nivelCombustivel: 0,
      distanciaAcumuladaMetros: 0,
      status: 'desconectado',
      conectado: false,
      dispositivoNome: null,
      atualizadoEm: new Date().toISOString()
    });

    try {
      setEncerrando(true);

      // 1. Obtém a coordenada real de Destino com GPS (fallback seguro para última coordenada válida da corrida, nunca 0,0)
      let latFinal =
        ultimaPosicaoOdometroRef.current?.lat ||
        ultimaPosicaoGravadaRef.current?.lat ||
        (Number(nativeSnapEncerramento?.latitude) || 0) ||
        veiculoAlvo.ultima_latitude ||
        0;
      let lngFinal =
        ultimaPosicaoOdometroRef.current?.lng ||
        ultimaPosicaoGravadaRef.current?.lng ||
        (Number(nativeSnapEncerramento?.longitude) || 0) ||
        veiculoAlvo.ultima_longitude ||
        0;
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 1500, // Timeout curto (1.5s) para encerramento veloz
              maximumAge: 10000
            });
          } else {
            reject(new Error('GPS indisponível'));
          }
        });
        if (pos.coords.latitude !== 0 || pos.coords.longitude !== 0) {
          latFinal = pos.coords.latitude;
          lngFinal = pos.coords.longitude;
        }
      } catch (e) {
        console.warn('[CondutorPWA] Mantendo última posição GPS conhecida:', e);
      }

      // 2. Gravar Obrigatoriamente a Coordenada Final ao Encerrar Turno / Liberar Carro (sem duplicação no mesmo segundo e com retenção SQLite offline)
      const odoFinalLiberacao = +((Number(veiculoAlvo.odometro_km) || 0) + distTotalSnapshotKm).toFixed(2);
      const tempFechamento = picoTempRef.current ?? (obdUltSnapshot.temperaturaMotor > 0 ? Math.round(obdUltSnapshot.temperaturaMotor) : (Number(nativeSnapEncerramento?.temperatura_motor) > 0 ? Math.round(Number(nativeSnapEncerramento.temperatura_motor)) : undefined));
      const tensaoFechamento = minTensaoRef.current ?? (obdUltSnapshot.tensaoBateria > 0 ? Number(obdUltSnapshot.tensaoBateria.toFixed(1)) : (Number(nativeSnapEncerramento?.tensao_bateria) > 0 ? Number(Number(nativeSnapEncerramento.tensao_bateria).toFixed(1)) : undefined));
      if (latFinal !== 0 || lngFinal !== 0) {
        let enviouPontoFinalOnline = false;
        if (typeof navigator === 'undefined' || navigator.onLine) {
          try {
            enviouPontoFinalOnline = await supabaseApi.enviarTelemetriaPosicao({
              veiculo_id: veiculoAlvo.id,
              tenant_id: veiculoAlvo.tenant_id || motorista?.tenant_id,
              motorista_id: motoristaIdAtual,
              sessao_id: sessaoIdAtual,
              latitude: latFinal,
              longitude: lngFinal,
              velocidade: 0,
              rumo: 0,
              ignicao: 0,
              rpm: 0,
              temperatura_motor: tempFechamento,
              tensao_bateria: tensaoFechamento,
              odometro_km: odoFinalLiberacao,
              distancia_percorrida_m: 0,
              status_operacional: 'desligado',
              evento_tipo: 'ENCERRAMENTO_TURNO',
              gravar_historico: true
            });
          } catch (e) {
            console.warn('[CondutorPWA] Falha ao enviar ponto final online (retendo no SQLite):', e);
          }
        }
        if (!enviouPontoFinalOnline) {
          await telemetriaQueue.enfileirarPonto({
            id: `fim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            tenant_id: String(veiculoAlvo.tenant_id || motorista?.tenant_id || 'tenant-pmcv'),
            veiculo_id: String(veiculoAlvo.id),
            sessao_id: sessaoIdAtual ? String(sessaoIdAtual) : undefined,
            motorista_id: motoristaIdAtual ? String(motoristaIdAtual) : undefined,
            latitude: latFinal,
            longitude: lngFinal,
            velocidade: 0,
            rumo: 0,
            rpm: 0,
            ignicao: false,
            temperatura_motor: tempFechamento,
            tensao_bateria: tensaoFechamento,
            odometro_km: odoFinalLiberacao,
            distancia_percorrida_m: 0,
            fonte_dado: (veiculoAlvo.tipo_fonte_rastreamento as any) || 'celular',
            capturado_em: new Date().toISOString(),
            sync_status: 'pendente'
          }).catch(() => {});
        }
      }

      // 3. Geocodificação reversa do Destino (com timeout rápido para não reter encerramento imediato)
      let enderecoDestino = 'Destino Registrado';
      try {
        enderecoDestino = await Promise.race([
          obterEnderecoReverso(latFinal, lngFinal),
          new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Timeout reverso')), 1200))
        ]);
      } catch (e) {
        enderecoDestino = `Lat: ${latFinal.toFixed(4)}, Lng: ${lngFinal.toFixed(4)}`;
      }

      // 4. Atualiza sessoes_viatura (finalizado_em: datetime('now'), status: 'finalizado')
      const inicioTime = sessaoReferencia?.iniciado_em ? new Date(sessaoReferencia.iniciado_em).getTime() : Date.now();
      const duracaoMinutos = Math.max(1, Math.round((Date.now() - inicioTime) / 60000));
      const kmPercorrido = distTotalSnapshotKm;
      const kmFinal = +((veiculoAlvo.odometro_km || 0) + kmPercorrido).toFixed(2);

      // Ajusta os pontos de GPS na malha viária real (Snap to Roads) para o asfalto das vias
      let trajetoParaGravar: [number, number][] = coordenadasTrajeto;
      if (coordenadasTrajeto.length >= 2) {
        try {
          const pontosCoord: Coordenada[] = coordenadasTrajeto.map(([lat, lng]) => ({ lat, lng }));
          const pontosCasados = await SnapToRoadService.ajustarNaMalhaViaria(pontosCoord);
          if (pontosCasados && pontosCasados.length >= 2) {
            trajetoParaGravar = pontosCasados.map(p => [p.lat, p.lng]);
          }
        } catch (snapErr) {
          console.warn('[CondutorPWA] Snap to road fallback para coordenadas originais:', snapErr);
        }
      }

      // Codifica a polilinha comprimida da rota percorrida e cravada nas vias
      const trajetoPolilinha = trajetoParaGravar.length > 0 ? encodePolyline(trajetoParaGravar) : null;

      // Consolidação das métricas reais acumuladas durante o percurso
      const consumoMedio = amostrasConsumoRef.current.length > 0
        ? +(amostrasConsumoRef.current.reduce((a, b) => a + b, 0) / amostrasConsumoRef.current.length).toFixed(1)
        : (trackerState.lastPoint?.km_l || 0);

      const velMax = picoVelocidadeRef.current >= 3.5
        ? Math.round(picoVelocidadeRef.current)
        : 0;

      const tempMax =
        picoTempRef.current ??
        (obdUltSnapshot.temperaturaMotor > 0 ? Math.round(obdUltSnapshot.temperaturaMotor) : null) ??
        (Number(nativeSnapEncerramento?.temperatura_motor) > 0 ? Math.round(Number(nativeSnapEncerramento.temperatura_motor)) : null) ??
        (trackerState.lastPoint?.temperatura_motor && trackerState.lastPoint.temperatura_motor > 0 ? Math.round(trackerState.lastPoint.temperatura_motor) : undefined);
      const rpmMax =
        picoRpmRef.current ??
        (obdUltSnapshot.rpm > 0 ? Math.round(obdUltSnapshot.rpm) : null) ??
        (Number(nativeSnapEncerramento?.rpm) > 0 ? Math.round(Number(nativeSnapEncerramento.rpm)) : null) ??
        (trackerState.lastPoint?.rpm && trackerState.lastPoint.rpm > 0 ? Math.round(trackerState.lastPoint.rpm) : undefined);
      const tensaoMin =
        minTensaoRef.current ??
        (obdUltSnapshot.tensaoBateria > 0 ? Number(obdUltSnapshot.tensaoBateria.toFixed(1)) : null) ??
        (Number(nativeSnapEncerramento?.tensao_bateria) > 0 ? Number(Number(nativeSnapEncerramento.tensao_bateria).toFixed(1)) : null) ??
        (trackerState.lastPoint?.tensao_bateria && trackerState.lastPoint.tensao_bateria > 0 ? Number(trackerState.lastPoint.tensao_bateria.toFixed(1)) : undefined);

      // Fusão e consolidação das distâncias por modalidade de hardware
      const distGpsM = distGpsSnapshotM;
      const distObdM = distObdSnapshotM;

      const tipoFonte = veiculoAlvo.tipo_fonte_rastreamento || 'celular';
      let qualidadeMedicao: 'OBD2_4G_NATIVO' | 'OBD2_BLUETOOTH' | 'FUSAO_HIBRIDA' | 'GPS_PURO' = 'GPS_PURO';
      let distFinalM = distGpsM;

      if (tipoFonte === 'obd_4g') {
        qualidadeMedicao = 'OBD2_4G_NATIVO';
        distFinalM = distObdM > 0 ? distObdM : distGpsM;
      } else if (tipoFonte === 'obd_bluetooth') {
        if (distObdM > 0) {
          qualidadeMedicao = 'OBD2_BLUETOOTH';
          distFinalM = distObdM;
        } else {
          qualidadeMedicao = 'GPS_PURO';
          distFinalM = distGpsM;
        }
      } else if (tipoFonte === 'hibrido') {
        if (distObdM > 0 && distGpsM > 0) {
          qualidadeMedicao = 'FUSAO_HIBRIDA';
          distFinalM = distObdM;
        } else if (distObdM > 0) {
          qualidadeMedicao = 'OBD2_4G_NATIVO';
          distFinalM = distObdM;
        } else {
          qualidadeMedicao = 'GPS_PURO';
          distFinalM = distGpsM;
        }
      } else {
        qualidadeMedicao = 'GPS_PURO';
        distFinalM = distGpsM;
      }

      const kmConsolidado = Number((distFinalM / 1000).toFixed(2));
      const kmFinalConsolidado = +((veiculoAlvo.odometro_km || 0) + kmConsolidado).toFixed(2);

      const agoraEncerramentoIso = new Date().toISOString();
      const tempoParadoFinalSeg = Math.max(0, Math.round(tempoParado || 0));
      const duracaoTotalFinalSeg = Math.max(60, Math.round(duracaoMinutos * 60));
      const tempoMovimentoFinalSeg = Math.max(0, duracaoTotalFinalSeg - tempoParadoFinalSeg);
      const consumoEstimadoFinalL = litrosConsumidosSessaoRef.current > 0
        ? Number(litrosConsumidosSessaoRef.current.toFixed(2))
        : (consumoMedio > 0 && kmConsolidado > 0 ? Number((kmConsolidado / consumoMedio).toFixed(2)) : null);
      const odoInicialSessao = Number(sessaoReferencia?.km_inicial ?? (sessaoReferencia as any)?.hodometro_inicial ?? veiculoAlvo.odometro_km ?? 0);

      const resumoDadosFechamento = {
        origem_nome: sessaoReferencia?.origem_nome || origemTexto || null,
        origem_lat: sessaoReferencia?.origem_lat ?? null,
        origem_lng: sessaoReferencia?.origem_lng ?? null,
        destino_nome: enderecoDestino,
        destino_lat: latFinal,
        destino_lng: lngFinal,
        duracao_minutos: duracaoMinutos,
        tempo_parado_minutos: Math.round(tempoParadoFinalSeg / 60),
        velocidade_maxima: velMax,
        consumo_medio_kml: consumoMedio,
        temp_motor_max: tempMax ?? null,
        rpm_maximo: rpmMax ?? null,
        tensao_bateria_min: tensaoMin ?? null,
        alerta_superaquecimento: (tempMax !== undefined && tempMax >= 105) ? 1 : 0,
        trajeto_polilinha: trajetoPolilinha
      };

      const dadosFechamento: Partial<SessaoViatura> & Record<string, any> = {
        tenant_id: veiculoAlvo.tenant_id || motorista?.tenant_id,
        motorista_id: motoristaIdAtual || undefined,
        iniciado_em: sessaoReferencia?.iniciado_em || agoraEncerramentoIso,
        finalizado_em: agoraEncerramentoIso,
        encerrado_em: agoraEncerramentoIso,
        status: 'finalizado',
        destino_nome: enderecoDestino,
        destino_lat: latFinal,
        destino_lng: lngFinal,
        km_inicial: odoInicialSessao,
        hodometro_inicial: odoInicialSessao,
        km_final: kmFinalConsolidado,
        hodometro_final: kmFinalConsolidado,
        distancia_km: kmConsolidado,
        distancia_total_km: kmConsolidado,
        distancia_gps_m: distGpsM,
        distancia_obd_m: distObdM,
        distancia_final_m: distFinalM,
        tempo_movimento_segundos: tempoMovimentoFinalSeg,
        tempo_parado_segundos: tempoParadoFinalSeg,
        consumo_combustivel_estimado: consumoEstimadoFinalL,
        qualidade_medicao: qualidadeMedicao,
        duracao_minutos: duracaoMinutos,
        consumo_medio_kml: consumoMedio,
        velocidade_maxima: velMax,
        temp_motor_max: tempMax,
        rpm_maximo: rpmMax,
        tensao_bateria_min: tensaoMin,
        alerta_superaquecimento: (tempMax !== undefined && tempMax >= 105) ? 1 : 0,
        trajeto_polilinha: trajetoPolilinha,
        dados_fechamento: resumoDadosFechamento,
        expurgo_status: 'consolidado'
      };

      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setVelocidade(0);

      // Descarrega qualquer ponto pendente no buffer antes de fechar a sessão (BUILD-220)
      try {
        await descarregarBufferSupabase();
      } catch (e) {}

      // Encerramento seguro e persistência durável no SQLite nativo antes da rede
      if (sessaoIdAtual) {
        await telemetriaQueue.enfileirarEventoSessao({
          tipo: 'FIM_SESSAO',
          sessao: {
            id: String(sessaoIdAtual),
            veiculo_id: veiculoIdAtual,
            motorista_id: motoristaIdAtual || null,
            tenant_id: veiculoAlvo.tenant_id || motorista?.tenant_id,
            iniciada_em: sessaoReferencia?.iniciado_em || null,
            encerrada_em: dadosFechamento.encerrado_em || dadosFechamento.finalizado_em || new Date().toISOString(),
            odometro_inicial: odoInicialSessao,
            odometro_final: dadosFechamento.km_final ?? null,
            distancia_gps_m: dadosFechamento.distancia_gps_m ?? 0,
            distancia_obd_m: dadosFechamento.distancia_obd_m ?? 0,
            distancia_final_m: dadosFechamento.distancia_final_m ?? 0,
            tempo_movimento_segundos: tempoMovimentoFinalSeg,
            tempo_parado_segundos: tempoParadoFinalSeg,
            consumo_combustivel_estimado: consumoEstimadoFinalL,
            qualidade_medicao: qualidadeMedicao,
            dados_fechamento: resumoDadosFechamento,
            status: 'ENCERRADA'
          }
        }).catch((errFimQueue) => {
          console.warn('[CondutorPWA] Erro não-bloqueante ao enfileirar FIM_SESSAO:', errFimQueue);
        });
      }

      // Encerramento Atômico e Síncrono da Sessão no Supabase (tolerante a Modo Avião / Offline)
      let encerramentoOnlineConfirmado = false;
      try {
        if (typeof navigator === 'undefined' || navigator.onLine) {
          await encerrarSessaoCompleta(
            sessaoIdAtual,
            veiculoIdAtual,
            distFinalM,
            dadosFechamento
          );
          encerramentoOnlineConfirmado = true;
        }
      } catch (e) {
        console.warn('[CondutorPWA] Erro no encerramento online da sessão (mantido pendente no SQLite para sync futuro):', e);
      }

      // Garante encerramento local no SQLite nativo e só marca como sincronizada se o Supabase confirmou
      if (!sqliteStorage.isAvailable()) {
        await sqliteStorage.init().catch(() => false);
      }
      if (sqliteStorage.isAvailable() && sessaoIdAtual) {
        try {
          await sqliteStorage.encerrarSessaoLocal(
            String(sessaoIdAtual),
            dadosFechamento.encerrado_em || undefined,
            dadosFechamento.km_final,
            {
              distancia_gps_m: dadosFechamento.distancia_gps_m,
              distancia_obd_m: dadosFechamento.distancia_obd_m,
              distancia_final_m: dadosFechamento.distancia_final_m
            }
          );
          if (encerramentoOnlineConfirmado) {
            await sqliteStorage.marcarSessaoSincronizada(String(sessaoIdAtual));
          }
          console.log(`[CondutorPWA] Sessão local encerrada no SQLite nativo (${encerramentoOnlineConfirmado ? 'SYNCED' : 'PENDING_OFFLINE'}):`, sessaoIdAtual);
        } catch (sqlErr) {
          console.warn('[CondutorPWA] Erro ao encerrar sessão no SQLite:', sqlErr);
        }
      }

      // Dispara o encerramento da sessão e marca viatura como desligada no Supabase (se online)
      try {
        if (typeof navigator === 'undefined' || navigator.onLine) {
          if (motoristaIdAtual) {
            await supabaseApi.encerrarTurnoCondutor(veiculoIdAtual, motoristaIdAtual, dadosFechamento);
          }
          if (sessaoIdAtual) {
            await supabaseApi.encerrarSessaoViatura(sessaoIdAtual, dadosFechamento);
          }
          await supabaseApi.finalizarTurno(veiculoIdAtual);
        }
      } catch (e) {
        console.warn('[CondutorPWA] Aviso na finalização no Supabase (retido no SQLite):', e);
      }

      // Desconecta o scanner OBD2 Bluetooth e zera os PIDs no app e na ponte nativa, preparando o ciclo Zero-Touch para a próxima partida
      try {
        obdBluetoothService.desconectar(false);
      } catch (e) {}
      try {
        const bridge = typeof window !== 'undefined' ? (window as any).NativeForegroundService : null;
        if (bridge?.updateObdTelemetryFull) {
          bridge.updateObdTelemetryFull(0, false, 0, 0, 0, 0, 0);
        } else if (bridge?.updateObdTelemetry) {
          bridge.updateObdTelemetry(0, false);
        }
      } catch {}

      // Atualização estrita e imediata na tabela 'veiculos' do Supabase (se online)
      try {
        if (typeof navigator === 'undefined' || navigator.onLine) {
          await supabaseApi.atualizarStatusVeiculo(veiculoAlvo.id, {
            status_operacional: 'desligado',
            motorista_id: null,
            ultima_ignicao: 0,
            ultimo_rpm: 0,
            ultima_velocidade: 0,
            ultima_atualizacao: new Date().toISOString()
          });
        }
      } catch (e) {}

      gpsTrackerService.stopTracking();
      // Se houver internet, drena os lotes pendentes do SQLite para o Supabase.
      // IMPORTANTE: NUNCA chamar limparTodaFila() aqui para preservar pontos/fechamento em Modo Avião!
      try {
        if (typeof navigator === 'undefined' || navigator.onLine) {
          await descarregarFilaOffline();
          await telemetriaQueue.drenarFilaCompletaAoReconectar().catch(() => {});
        }
      } catch (e) {}

      // Reativa o loop Zero-Touch após o retorno para 'Aguardando Viatura' (pronto para o próximo motorista/partida)
      setTimeout(() => {
        try {
          obdBluetoothService.iniciarRetryLoopAutonomo();
        } catch {}
      }, 2500);

      // Rotina de expurgo desativada: mantém os registros em historico_posicoes intactos
      // Encerra explicitamente o serviço de primeiro plano nativo (STOP_SERVICE) apenas aqui no encerramento real da corrida
      await liberarWakeLock(true);
      gerenciarNotificacaoPersistente(false);

      // Limpeza imediata e atômica dos estados do React para retornar imediatamente à tela limpa 'Aguardando Viatura'
      setSessaoAtiva(null);
      sessaoAtivaRef.current = null;
      setVeiculoAtivo(null);
      veiculoAtivoRef.current = null;
      setModalConfirmarEncerramento(false);
      encerrandoRef.current = false;
      motorDesligadoCorteRef.current = false;
      setMotorDesligadoUi(false);
      inicioCorteIgnicaoRef.current = null;
      inicioRepousoRef.current = null;
      inicioSessaoTimeRef.current = 0;
      ciclosRpmZeroConsecutivosRef.current = 0;
      ciclosSemMotorIgnicaoRef.current = 0;
      emParadaTemporariaModoARef.current = false;

      // Limpeza de chaves de persistência de sessão e turno
      localStorage.removeItem('frotas360_sessao_ativa');
      localStorage.removeItem('frotas360_turno_ativo');
      sessionStorage.removeItem('frotas360_pending_veiculo_id');

      // Reset atômico e limpeza total do cockpit para repouso (zerando KM, velocidade, consumo, RPM e temporizador)
      obdBluetoothService.resetOdometria();
      resetarWatchdogIgnicao();
      distanciaGpsMetrosRef.current = 0;
      distanciaObdMetrosRef.current = 0;
      litrosConsumidosSessaoRef.current = 0;
      setVelocidade(0);
      ultimaVelocidadeRef.current = 0;
      velocidadeRef.current = 0;
      setDistanciaTotal(0);
      distanciaTotalRef.current = 0;
      setTempoParado(0);
      setDuracaoTurno('00:00:00');
      setCoordenadasTrajeto([]);
      picoTempRef.current = null;
      picoRpmRef.current = null;
      minTensaoRef.current = null;
      amostrasConsumoRef.current = [];
      picoVelocidadeRef.current = 0;
      ultimaPosicaoGravadaRef.current = null;
      ultimaPosicaoOdometroRef.current = null;
      ultimoPontoCalculoVelRef.current = null;
      ultimaCoordenadaHaversineRef.current = null;
      ultimaGravacaoHistoricoTimeRef.current = 0;
      ultimoEnvioTelemetriaTimeRef.current = 0;
      ultimoHeadingGravadoRef.current = null;
      ultimoPontoCalculoVelRef.current = null;
      ultimaVelocidadeRef.current = 0;

      // Reseta estado local de telemetria OBD para repouso
      setObdData({
        rpm: 0,
        velocidade: 0,
        temperaturaMotor: 0,
        tensaoBateria: 0.0,
        maf: 0,
        nivelCombustivel: 0,
        distanciaAcumuladaMetros: 0,
        status: 'desconectado',
        conectado: false,
        dispositivoNome: null,
        atualizadoEm: new Date().toISOString()
      });

      // Toca o som de finalização em encerramento com sucesso
      audioFeedback.tocarFimCorrida();

      // Atualiza a lista de viaturas disponíveis em background
      if (motorista?.tenant_id) {
        supabaseApi.getVeiculos(undefined, motorista.tenant_id).then(veics => {
          if (veics) setVeiculosDisponiveis(veics);
        }).catch(() => {});
      }

      // Feedback visual / Notificação
      setToastNotificacao('Corrida e Turno encerrados com sucesso.');
      setTimeout(() => setToastNotificacao(null), 4000);

      if (deslogarCondutor) {
        localStorage.removeItem(CONDUTOR_AUTH_KEY);
        localStorage.removeItem('frotas360_driver_session');
        localStorage.removeItem('frotas360_condutor_token');
        setMotorista(null);
      }
    } catch (err: any) {
      console.error('[CondutorPWA] Erro ao encerrar turno:', err);
      // Mesmo em caso de erro residual de rede, reseta o estado da UI para não manter o condutor preso
      setSessaoAtiva(null);
      setVeiculoAtivo(null);
      setModalConfirmarEncerramento(false);
      encerrandoRef.current = false;
      setToastNotificacao('Turno encerrado localmente.');
      setTimeout(() => setToastNotificacao(null), 4000);
    } finally {
      setEncerrando(false);
      setModalConfirmarEncerramento(false);
    }
  };

  // Carregamento inicial de validação
  if (carregandoAuth) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6">
        <div className="w-12 h-12 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin mb-4" />
        <h2 className="text-base font-bold tracking-tight">Validando Acesso do Condutor...</h2>
        <p className="text-xs text-slate-400 mt-1">Conectando ao Supabase Nativo...</p>
      </div>
    );
  }

  // TELA DE ACESSO DIRETO SEM ATRITO (Se não autenticado e sem token)
  // ZERO textboxes manuais, ZERO botões fictícios (GCM/SAMU)
  if (!motorista) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-between max-w-md mx-auto relative border-x border-slate-900 shadow-2xl">
        {/* Banner de download do APK para usuários web */}
        {!Capacitor.isNativePlatform() && (
          <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 p-2.5 px-4 text-center sticky top-0 z-40 shadow-lg border-b border-amber-500/30">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2">
              <div className="text-left">
                <p className="text-[11px] font-bold text-white leading-tight">
                  Para conectar leitores OBD2 Bluetooth Clássicos (SPP/PIN 1234), utilize o Aplicativo Nativo.
                </p>
              </div>
              <a
                href="/download/frotas360.apk"
                download="frotas360.apk"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-950 hover:bg-slate-100 rounded-xl font-black text-xs uppercase tracking-wide shadow-md transition shrink-0 active:scale-95"
              >
                <Download className="w-3.5 h-3.5 text-amber-600" />
                <span>Baixar e Instalar APK</span>
              </a>
            </div>
          </div>
        )}

        <div className="p-6 flex flex-col justify-between flex-1">
          <div className="pt-6 text-center space-y-4">
            <div className="w-20 h-20 rounded-3xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white font-black text-3xl flex items-center justify-center mx-auto shadow-2xl shadow-emerald-950/50 border border-emerald-400/30">
              F360
            </div>
            <div>
              <div className="flex items-center justify-center gap-2">
                <h1 className="text-2xl font-black tracking-tight text-white uppercase">
                  Frotas 360 - Cockpit do Condutor
                </h1>
                {Capacitor.isNativePlatform() && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold text-[10px]">
                    🤖 APK Nativo
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Aponte a câmera para o QR Code do seu Crachá para iniciar
              </p>
            </div>
          </div>

          <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-5 my-auto text-center">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto">
              <UserCheck className="w-7 h-7" />
            </div>

            <div>
              <h2 className="text-base font-bold text-white">Autenticação Direta do Condutor</h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Aponte a câmera para o <strong>QR Code do seu Crachá</strong> para entrar diretamente na operação.
              </p>
            </div>

            {erroAuth && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-300 text-xs flex items-center gap-2 text-left">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{erroAuth}</span>
              </div>
            )}

            {/* Botão de Leitura de Crachá */}
            <button
              onClick={() => abrirScanner('cracha')}
              className="w-full py-4 px-6 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-98 text-white font-black text-sm uppercase tracking-wider rounded-2xl shadow-xl shadow-emerald-950/60 transition flex items-center justify-center gap-3 cursor-pointer"
            >
              <Camera className="w-5 h-5" />
              <span>📷 LER QR CODE DO MEU CRACHÁ</span>
            </button>

            {/* Inserir Token Manualmente */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const input = form.elements.namedItem('tokenInput') as HTMLInputElement;
                if (input && input.value.trim()) {
                  handleQrCodeLido(input.value.trim(), 'cracha');
                }
              }}
              className="pt-2 border-t border-slate-800/80 flex items-center gap-2"
            >
              <input
                name="tokenInput"
                type="text"
                placeholder="Ou digite o Token do crachá..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-mono"
              />
              <button
                type="submit"
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 rounded-xl text-xs font-bold transition shrink-0"
              >
                Entrar
              </button>
            </form>
          </div>

          <div className="text-center text-[11px] text-slate-500 pb-2 space-y-1">
            <div>CCO Frotas 360 • Acesso Operacional via Supabase</div>
            <div className="text-[11px] text-emerald-400 font-mono font-semibold tracking-wider">
              Frotas 360 {getFullVersionString()}
            </div>
            {Capacitor.isNativePlatform() && (
              <div>
                <button
                  type="button"
                  onClick={() => {
                    sessionStorage.setItem('frotas360_acesso_admin', '1');
                    window.location.href = '/login';
                  }}
                  className="text-slate-500 hover:text-slate-300 underline text-[10px] cursor-pointer"
                >
                  Acesso Administrativo CCO (Gestores)
                </button>
              </div>
            )}
          </div>

        {/* Modal de Câmera */}
        {cameraAberta && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-4 animate-fade-in">
            <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-sm overflow-hidden flex flex-col shadow-2xl">
              <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Camera className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-bold text-white">Escanear Crachá do Condutor</h3>
                </div>
                <button
                  onClick={fecharScanner}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 flex flex-col items-center justify-center">
                <div 
                  id="qr-reader-container" 
                  className="w-full aspect-square bg-slate-950 rounded-2xl overflow-hidden border-2 border-emerald-500/50 shadow-inner"
                />
                <p className="text-[11px] text-slate-400 mt-3 text-center">
                  Posicione o QR Code do crachá dentro do quadrado
                </p>

                {erroScanner && (
                  <div className="mt-3 p-2.5 bg-rose-500/15 border border-rose-500/30 rounded-xl text-rose-300 text-xs text-center">
                    {erroScanner}
                  </div>
                )}
              </div>

              <div className="p-3 border-t border-slate-800 bg-slate-950/80 text-center">
                <button
                  type="button"
                  onClick={fecharScanner}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-xs font-bold rounded-xl text-white"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        )}
        </div>
      </div>
    );
  }

  // Nome da secretaria ou departamento para o cabeçalho
  const depto = departamentos.find(d => String(d.id) === String(motorista.departamento_id));
  const lotacaoTexto = motorista.departamento_nome || (depto ? depto.nome : null) || motorista.secretaria_nome || activeTenant?.nome_fantasia || activeTenant?.nome || 'Secretaria Operacional';

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-between max-w-md mx-auto border-x border-slate-900 shadow-2xl relative">
      {/* ============================================================== */}
      {/* BANNER FIXO NO TOPO: AVISO E DOWNLOAD DO APK NATIVO (SE WEB)   */}
      {/* ============================================================== */}
      {!Capacitor.isNativePlatform() && (
        <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 p-2.5 px-4 text-center sticky top-0 z-40 shadow-lg border-b border-amber-500/30">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2">
            <div className="text-left">
              <p className="text-[11px] font-bold text-white leading-tight">
                Para conectar leitores OBD2 Bluetooth Clássicos (SPP/PIN 1234), utilize o Aplicativo Nativo.
              </p>
            </div>
            <a
              href="/download/frotas360.apk"
              download="frotas360.apk"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-950 hover:bg-slate-100 rounded-xl font-black text-xs uppercase tracking-wide shadow-md transition shrink-0 active:scale-95"
            >
              <Download className="w-3.5 h-3.5 text-amber-600" />
              <span>Baixar e Instalar APK do Frotas 360</span>
            </a>
          </div>
        </div>
      )}

      {/* CABEÇALHO: LOGO DA ENTIDADE, NOME DO CONDUTOR E SECRETARIA     */}
      {/* ============================================================== */}
      <header className="bg-slate-900/95 border-b border-slate-800/80 px-3.5 py-2.5 sticky top-0 z-30 backdrop-blur-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {activeTenant?.logo_url ? (
              <img 
                src={activeTenant.logo_url} 
                alt="Logo da Entidade" 
                className="w-9 h-9 object-contain rounded-xl bg-slate-950 border border-slate-700 p-1"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white font-black text-sm flex items-center justify-center shadow-md">
                F360
              </div>
            )}
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="text-sm font-black text-white tracking-tight">{motorista.nome}</h1>
                <span className="px-1.5 py-0.5 bg-emerald-500/15 text-emerald-400 text-[10px] font-bold rounded border border-emerald-500/30">
                  CNH {motorista.cnh_categoria || 'B'}
                </span>
              </div>
              <p className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                <Building2 className="w-3 h-3 text-slate-500 shrink-0" />
                <span className="truncate max-w-[210px]">{lotacaoTexto}</span>
              </p>
            </div>
          </div>

          <button
            onClick={handleLogout}
            title="Sair / Trocar de Crachá"
            className="p-1.5 text-slate-400 hover:text-rose-400 rounded-xl hover:bg-slate-800 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        {/* Barra de conectividade e status */}
        <div className="mt-2 pt-1.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 text-slate-400">
              {trackerState.isOnline ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>
                {!trackerState.isOnline
                  ? 'Offline'
                  : 'Online Supabase'}
              </span>
            </span>

            {/* Atalho Rápido para o Relógio de Diagnóstico (🩺) */}
            <button
              type="button"
              onClick={() => {
                carregarRelogioDiagnostico();
                setModalDiagnosticosAberto(true);
              }}
              className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 active:scale-95 transition text-[10px] font-mono font-bold cursor-pointer"
              title="Abrir 'Relógio' de Diagnóstico Nativo (🩺)"
            >
              <span>🩺</span>
              <span>Diagnóstico</span>
            </button>

            {/* Indicador de Ambiente Nativo APK (SPP) vs Web PWA (BLE) */}
            {Capacitor.isNativePlatform() ? (
              <span className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-bold text-[10px]">
                🤖 App Nativo - OBD2 Serial Ativo
              </span>
            ) : (
              <a
                href="/download/frotas360.apk"
                download="frotas360.apk"
                className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30 font-semibold text-[10px] hover:bg-amber-500/25 transition"
                title="Para scanners SPP (como ELM327 azul), clique para baixar o APK nativo"
              >
                🌐 Web PWA (BLE) • Baixar APK
              </a>
            )}

            {(trackerState.fonteDado === 'obd_bluetooth' || veiculoAtivo?.tipo_fonte_rastreamento === 'obd_bluetooth') && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await obdBluetoothService.conectar();
                  } catch (err: any) {
                    if (err?.name !== 'NotFoundError' && err?.name !== 'SecurityError') {
                      console.warn('[OBD Bluetooth] Erro:', err);
                    }
                  }
                }}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-full border transition-all cursor-pointer ${
                  (trackerState.bluetoothConnected || obdData.status === 'conectado_bluetooth')
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/30 hover:bg-rose-500/25 active:scale-95'
                }`}
                title={(trackerState.bluetoothConnected || obdData.status === 'conectado_bluetooth') ? 'OBD2 Conectado' : 'Clique para parear e conectar leitor OBD2'}
              >
                {(trackerState.bluetoothConnected || obdData.status === 'conectado_bluetooth') ? (
                  <Bluetooth className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <BluetoothOff className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
                )}
                <span className="font-semibold text-[10px]">
                  {(trackerState.bluetoothConnected || obdData.status === 'conectado_bluetooth') ? 'OBD2 Ativo' : 'Toque p/ Conectar OBD2'}
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 text-[11px] font-semibold">
            {sessaoAtiva ? (
              <span className="text-emerald-400 flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Turno Ativo
              </span>
            ) : (
              <span className="text-slate-400 flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-slate-500" />
                Aguardando Viatura
              </span>
            )}
          </div>
        </div>
      </header>

      {/* ============================================================== */}
      {/* CONTEÚDO PRINCIPAL (EXATAMENTE 2 ESTADOS)                      */}
      {/* ============================================================== */}
      <main className="px-3.5 py-2.5 flex-1 flex flex-col justify-center space-y-3 relative">
        {/* Toast Notificação de Encerramento Automático */}
        {toastNotificacao && (
          <div className="fixed top-16 left-4 right-4 z-50 max-w-sm mx-auto bg-emerald-950/90 border border-emerald-500/50 text-emerald-200 text-xs font-semibold px-4 py-3 rounded-2xl shadow-2xl backdrop-blur-md flex items-center gap-2 animate-in fade-in slide-in-from-top-4 duration-300">
            <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastNotificacao}</span>
          </div>
        )}

        {/* ============================================================== */}
        {/* ESTADO A: DISPONÍVEL (VARREDURA ZERO-TOUCH ATIVA)             */}
        {/* ============================================================== */}
        {!sessaoAtiva ? (
          <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-5 text-center space-y-4 shadow-xl my-auto">
            <div className="w-16 h-16 rounded-2xl bg-slate-800/80 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400 shadow-inner relative">
              <Car className="w-8 h-8" />
              <div className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-emerald-400 rounded-full animate-ping" />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <h2 className="text-lg font-black text-white">Zero-Touch • Aguardando Viatura</h2>
              </div>
              <p className="text-[11px] text-slate-400 max-w-xs mx-auto leading-relaxed">
                Aproxime-se do veículo ou ligue a ignição. O Frotas 360 detecta o leitor OBD2 pareado, inicia o turno automaticamente e encerra ao desligar o motor.
              </p>
            </div>

            {/* Radar / Status de Busca */}
            <div className="p-2.5 bg-slate-950/70 border border-slate-800 rounded-xl flex items-center justify-center gap-2 text-xs text-emerald-300 font-mono">
              <Bluetooth className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
              <span>Escaneando adaptadores Bluetooth pareados...</span>
            </div>

            {/* Ações da Tela de Espera (visíveis para todos os condutores, sem restrição de perfil) */}
            <div className="pt-2 border-t border-slate-800/80 space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  executarAutoDetectZeroTouch(
                    motorista?.id ? String(motorista.id) : undefined,
                    veiculosDisponiveis
                  ).then(async (match) => {
                    if (!match) return;
                    const macMatchNorm = normalizarMacBluetooth(match.macAddress);
                    let v =
                      (match.veiculoId
                        ? veiculosDisponiveis.find(vi => String(vi.id) === String(match.veiculoId))
                        : undefined) ||
                      (macMatchNorm
                        ? veiculosDisponiveis.find(
                            vi =>
                              normalizarMacBluetooth(
                                vi.obd_mac_bluetooth ||
                                  vi.bluetooth_mac_dispositivo ||
                                  vi.dispositivo?.mac_bluetooth ||
                                  vi.dispositivo?.identificador_hardware
                              ) === macMatchNorm
                          )
                        : undefined) ||
                      (match.placa
                        ? veiculosDisponiveis.find(vi => vi.placa.toUpperCase() === match.placa.toUpperCase())
                        : undefined);

                    if (!v && macMatchNorm) {
                      v = (await supabaseApi.buscarVeiculoPorMac(macMatchNorm, motorista?.tenant_id || activeTenant?.id).catch(() => null)) || undefined;
                    }
                    if (v) assumirViaturaOperacional(v);
                  });
                }}
                className="w-full py-2.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>🔄 Tentar Reconectar Viatura Agora</span>
              </button>

              <button
                type="button"
                onClick={() => abrirScanner('viatura')}
                disabled={iniciandoTurno}
                className="w-full py-2.5 bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/40 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-4 h-4 text-cyan-300" />
                <span>Escanear QR Code da Viatura</span>
              </button>

              <button
                type="button"
                onClick={abrirSelecaoManual}
                disabled={iniciandoTurno}
                className="w-full py-2 bg-slate-800/70 hover:bg-slate-800 text-slate-200 border border-slate-700/80 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Car className="w-3.5 h-3.5 text-slate-300" />
                <span>Selecionar veículo manualmente</span>
              </button>
            </div>
          </div>
        ) : (
          /* ============================================================== */
          /* ESTADO B: TURNO ATIVO / EM VIAGEM (VEÍCULO VINCULADO)           */
          /* ============================================================== */
          <div className="space-y-3 my-auto">
            {/* Card com Placa, Modelo, Origem, Horário de Início e Telemetria */}
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-3.5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block">
                    Viatura em Operação
                  </span>
                  <div className="flex items-center gap-2 mt-0.5">
                    {/* Placa Estilo Mercosul */}
                    <span className="font-mono text-xl font-black text-white bg-slate-950 px-2.5 py-0.5 rounded-lg border border-slate-700 tracking-wider">
                      {veiculoAtivo?.placa || 'VIATURA'}
                    </span>
                    {(() => {
                      const stChave = (veiculoAtivo?.status_operacional as keyof typeof STATUS_ROTULOS) || (velocidade >= 2 ? 'em_transito' : 'parado_ligado');
                      const isParadaProlongada = (velocidade <= 2 || stChave === 'parado_ligado') && tempoParadoSegundos >= tempoLimiteParadaSegundos;
                      const rotulo = isParadaProlongada
                        ? {
                            nome: `Parada Prolongada (${Math.floor(tempoParadoSegundos / 60)}m)`,
                            cor: 'text-rose-400',
                            bg: 'bg-rose-500/15',
                            border: 'border-rose-500/30'
                          }
                        : (STATUS_ROTULOS[stChave] || STATUS_ROTULOS.em_transito);
                      const dotBg = isParadaProlongada
                        ? 'bg-rose-500'
                        : (stChave === 'em_transito' ? 'bg-emerald-400' : (stChave === 'parado_ligado' ? 'bg-amber-400' : 'bg-cyan-400'));
                      return (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${rotulo.bg} ${rotulo.cor} border ${rotulo.border} flex items-center gap-1.5`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${dotBg} animate-pulse`} />
                          <span>{rotulo.nome}</span>
                        </span>
                      );
                    })()}
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-[9px] text-slate-500 font-semibold block">Tempo em Curso</span>
                  <span className="font-mono text-sm font-black text-cyan-400">{duracaoTurno}</span>
                </div>
              </div>

              <div className="text-[11px] text-slate-300 border-t border-slate-800/80 pt-2 flex items-center justify-between">
                <span className="font-semibold">{veiculoAtivo?.marca} {veiculoAtivo?.modelo} ({veiculoAtivo?.ano})</span>
                {(trackerState.fonteDado === 'obd_bluetooth' || veiculoAtivo?.tipo_fonte_rastreamento === 'obd_bluetooth') ? (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await obdBluetoothService.conectar();
                      } catch (err: any) {
                        if (err?.name !== 'NotFoundError' && err?.name !== 'SecurityError') {
                          console.warn('[OBD Bluetooth] Erro:', err);
                        }
                      }
                    }}
                    className={`font-mono text-[10px] px-2 py-0.5 rounded-lg border cursor-pointer transition-all ${
                      obdData.status === 'conectado_bluetooth' || trackerState.bluetoothConnected
                        ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                        : 'bg-rose-500/15 text-rose-300 border-rose-500/30 animate-pulse'
                    }`}
                  >
                    {obdData.status === 'conectado_bluetooth' || trackerState.bluetoothConnected
                      ? '🔵 OBD2 Conectado'
                      : '⚡ Conectar OBD2 Bluetooth'}
                  </button>
                ) : (
                  <span className="font-mono text-[10px] text-slate-400">
                    📱 GPS do Telemóvel
                  </span>
                )}
              </div>

              {/* VELOCIDADE REAL DO CONDUTOR (BUILD-152) */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl px-3.5 py-2 flex items-center justify-between shadow-lg">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-400">
                    <Gauge className="w-5 h-5"/>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold tracking-wider text-slate-400 uppercase">Velocidade Atual</span>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-2xl font-black text-white font-mono leading-none">
                        {(obdData.status === "conectado_bluetooth" || trackerState.bluetoothConnected) && obdData.velocidade > 0
                          ? Number(obdData.velocidade)
                          : (velocidade < 4 ? 0 : Math.round(velocidade))}
                      </span>
                      <span className="text-[10px] font-bold text-slate-400">km/h</span>
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <span className={`text-[9px] font-semibold px-2 py-0.5 rounded-full border ${
                    (obdData.status === "conectado_bluetooth" || trackerState.bluetoothConnected) && obdData.velocidade > 0
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                      : "bg-sky-500/10 text-sky-400 border-sky-500/30"
                  }`}>
                    {(obdData.status === "conectado_bluetooth" || trackerState.bluetoothConnected) && obdData.velocidade > 0 ? "ECU OBD2" : "GPS"}
                  </span>
                </div>
              </div>

              {/* Origem e Horário de Início */}
              <div className="px-3 py-2 bg-slate-950/80 border border-slate-800 rounded-2xl space-y-1">
                <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-semibold">
                  <MapPin className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span>Origem Registrada:</span>
                </div>
                <p className="text-[11px] text-white font-medium pl-4.5 leading-snug">{origemTexto}</p>
                <div className="text-[9px] text-slate-500 font-mono pl-4.5 flex items-center gap-1">
                  <Clock className="w-2.5 h-2.5 text-slate-600" />
                  <span>Iniciado às {new Date(sessaoAtiva.iniciado_em).toLocaleTimeString('pt-BR')}</span>
                </div>
              </div>

              {/* Telemetria (ECU & GPS) */}
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                {/* TACÔMETRO / CONTA-GIROS DA ECU (RPM EM TEMPO REAL) */}
                {(obdData.status === 'conectado_bluetooth' || trackerState.bluetoothConnected || trackerState.fonteDado === 'obd_bluetooth' || veiculoAtivo?.tipo_fonte_rastreamento === 'obd_bluetooth' || veiculoAtivo?.tipo_fonte_rastreamento === 'obd2' || Boolean((veiculoAtivo as any)?.leitor_obd_id || (veiculoAtivo as any)?.id_obd)) ? (
                  <div className="col-span-2 bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 border border-emerald-500/30 rounded-2xl px-3 py-2 shadow-xl relative overflow-hidden">
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="text-[9px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${(!motorDesligadoUi && !motorDesligadoCorteRef.current && (obdData.rpm > 0 || velocidade >= 2)) ? 'bg-emerald-400 animate-ping' : 'bg-slate-600'}`} />
                        Tacômetro ECU • Giro do Motor
                      </span>
                      <span className="text-[8px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                        RPM LIVE
                      </span>
                    </div>

                    {/* Cluster Analógico Integrado: Temperatura (C-H), Tacômetro (RPM x100) e Combustível (E-F) */}
                    <div className="my-0.5">
                      {(() => {
                        const motorCortado = motorDesligadoUi || motorDesligadoCorteRef.current || (obdData.ignicao === false && obdData.rpm <= 0 && velocidade < 1.5);
                        const rpmDireto = motorCortado
                          ? 0
                          : (obdData.rpm > 0
                            ? obdData.rpm
                            : (obdData.status === 'conectado_bluetooth' || obdData.ignicao === false ? 0 : (trackerState.lastPoint?.rpm || 0)));
                        const rpmRecenteUi = (!motorCortado && obdData.ignicao !== false && (Date.now() - ultimoRpmValidoRef.current.time <= 6000))
                          ? ultimoRpmValidoRef.current.rpm
                          : 0;
                        const rpmFallbackUi = motorCortado
                          ? 0
                          : (rpmDireto > 0
                            ? rpmDireto
                            : (velocidade >= 2
                              ? (rpmRecenteUi > 0 ? rpmRecenteUi : Math.min(4500, Math.round(900 + velocidade * 38)))
                              : (rpmRecenteUi > 0 ? rpmRecenteUi : 0)));
                        const ignicaoReal = !motorCortado && Boolean(rpmFallbackUi > 0 || velocidade >= 1.5);
                        const motorDesligadoLocal = motorCortado || (!ignicaoReal && rpmFallbackUi === 0);

                        return (
                          <ClusterAnalogico
                            rpm={motorDesligadoLocal ? 0 : rpmFallbackUi}
                            velocidade={motorDesligadoLocal ? 0 : velocidade}
                            temperatura={motorDesligadoLocal ? 40 : (obdData.temperaturaMotor > 0 ? obdData.temperaturaMotor : ((obdData as any).temperatura ?? trackerState.lastPoint?.temperatura_motor ?? null))}
                            nivelCombustivel={motorDesligadoLocal ? null : (obdData.nivelCombustivel > 0 ? obdData.nivelCombustivel : (trackerState.lastPoint?.nivel_combustivel ?? null))}
                            ignicaoLigada={!motorDesligadoLocal}
                            tamanho="md"
                          />
                        );
                      })()}
                    </div>

                    {/* Rodapé Interno com Velocidade e Ignição */}
                    <div className="flex items-center justify-between mt-1 pt-1 border-t border-slate-800/80 text-[9px] text-slate-400 font-medium">
                      <span>Velocidade: <strong className="text-white font-mono">{(motorDesligadoUi || motorDesligadoCorteRef.current) ? 0 : velocidade} km/h</strong></span>
                      {(() => {
                        const motorCortadoRodape = motorDesligadoUi || motorDesligadoCorteRef.current || (obdData.ignicao === false && obdData.rpm <= 0 && velocidade < 1.5);
                        const rpmDiretoRodape = motorCortadoRodape
                          ? 0
                          : (obdData.rpm > 0 ? obdData.rpm : (obdData.status === 'conectado_bluetooth' ? 0 : (trackerState.lastPoint?.rpm || 0)));
                        const rpmVal = motorCortadoRodape
                          ? 0
                          : (rpmDiretoRodape > 0
                            ? rpmDiretoRodape
                            : (velocidade >= 2 ? Math.min(4500, Math.round(900 + velocidade * 38)) : 0));
                        let statusAc = 'Desligado';
                        let corAc = 'text-slate-500 font-mono';
                        if (rpmVal > 900) {
                          statusAc = '⚡ Acionado';
                          corAc = 'text-emerald-300 font-mono';
                        } else if (rpmVal > 0) {
                          statusAc = 'Marcha Lenta';
                          corAc = 'text-amber-300 font-mono';
                        }
                        return (
                          <span>Acelerador: <strong className={corAc}>{statusAc}</strong></span>
                        );
                      })()}
                    </div>
                  </div>
                ) : (
                  /* Velocidade Instantânea GPS Celular */
                  <div className="bg-slate-950/80 border border-slate-800/80 rounded-2xl p-2 text-center">
                    <span className="text-[9px] font-bold text-slate-500 uppercase flex items-center justify-center gap-1">
                      <Gauge className="w-3 h-3 text-cyan-400" /> Velocidade
                    </span>
                    <div className="font-mono text-2xl font-black text-white mt-0.5 tracking-tight">
                      {velocidade}
                      <span className="text-[10px] font-normal text-slate-400 ml-1">km/h</span>
                    </div>
                    <span className="text-[8px] text-slate-400 block mt-0.5 font-medium">
                      {velocidade >= 2 ? '🟢 Em Movimento' : '🟡 Parado'}
                    </span>
                  </div>
                )}

                {/* Distância da Corrida */}
                <div className="bg-slate-950/80 border border-slate-800/80 rounded-2xl p-2.5 text-center">
                  <span className="text-[9px] font-bold text-slate-500 uppercase flex items-center justify-center gap-1">
                    <MapPin className="w-3 h-3 text-sky-400" /> Corrida Atual
                  </span>
                  {(() => {
                    const distInfo = formatarDistanciaDisplay(distanciaTotal);
                    return (
                      <div className="flex flex-col items-center justify-center mt-0.5">
                        <div className="flex items-baseline justify-center gap-1">
                          <span className="font-mono text-2xl font-black text-sky-400 tracking-tight">{distInfo.valor}</span>
                          <span className="text-[10px] font-semibold text-slate-400">{distInfo.unidade}</span>
                        </div>
                        <span className="text-[8px] text-slate-400 block mt-0.5 font-medium">
                          Distância Percorrida
                        </span>
                      </div>
                    );
                  })()}
                </div>

                {/* Consumo */}
                <div className="bg-slate-950/80 border border-slate-800/80 rounded-2xl p-2.5 text-center flex flex-col justify-between">
                  <span className="text-[9px] font-bold text-slate-500 uppercase flex items-center justify-center gap-1">
                    <Fuel className="w-3 h-3 text-emerald-400" /> Consumo
                  </span>
                  <div className="font-mono text-xl font-black text-emerald-400 mt-0.5">
                    {(trackerState.fonteDado === 'celular' && obdData.status !== 'conectado_bluetooth' && !trackerState.bluetoothConnected) ? (
                      <span className="text-slate-500 text-lg font-bold">--</span>
                    ) : (
                      (() => {
                        const motorCortadoCard = motorDesligadoUi || motorDesligadoCorteRef.current || (obdData.ignicao === false && obdData.rpm <= 0 && velocidade < 1.5);
                        if (motorCortadoCard) {
                          return <span className="text-slate-500 text-lg font-bold">--</span>;
                        }
                        const rpmAtual = obdData.rpm > 0 ? obdData.rpm : (obdData.status === 'conectado_bluetooth' ? 0 : (trackerState.lastPoint?.rpm || 0));
                        const velAtual = obdData.velocidade > 0 ? obdData.velocidade : velocidade;
                        if (velAtual >= 2 && trackerState.lastPoint?.km_l && trackerState.lastPoint.km_l > 0) {
                          return (
                            <>
                              {trackerState.lastPoint.km_l}
                              <span className="text-[10px] font-normal text-slate-400 ml-1">km/L</span>
                            </>
                          );
                        }
                        if (velAtual >= 2 && rpmAtual > 0) {
                          const maf = obdData.maf > 0 ? obdData.maf : (2.4 + ((rpmAtual * 1.6 * 0.75 * 1.184) / 120) * (0.35 + Math.min(velAtual, 120) / 200));
                          const lh = (maf * 3600) / (13.2 * 760);
                          const kml = Math.min(35, Math.max(1, +(velAtual / lh).toFixed(1)));
                          return (
                            <>
                              {kml}
                              <span className="text-[10px] font-normal text-slate-400 ml-1">km/L</span>
                            </>
                          );
                        }
                        if (rpmAtual > 300) {
                          const maf = obdData.maf > 0 ? obdData.maf : (2.0 + (rpmAtual / 800) * 0.9);
                          const lh = +((maf * 3600) / (13.2 * 760)).toFixed(1);
                          return (
                            <>
                              {lh}
                              <span className="text-[10px] font-normal text-slate-400 ml-1">L/h</span>
                            </>
                          );
                        }
                        return (
                          <>
                            {trackerState.lastPoint?.km_l ?? '--'}
                            <span className="text-[10px] font-normal text-slate-400 ml-1">km/L</span>
                          </>
                        );
                      })()
                    )}
                  </div>
                  {(trackerState.fonteDado === 'celular' && obdData.status !== 'conectado_bluetooth' && !trackerState.bluetoothConnected) && (
                    <span className="inline-block text-[8px] font-semibold text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-full mt-0.5 border border-amber-400/20">
                      Requer OBD2
                    </span>
                  )}
                </div>

                {/* RPM */}
                <div className="bg-slate-950/80 border border-slate-800/80 rounded-2xl p-2 text-center flex flex-col justify-between">
                  <span className="text-[9px] font-bold text-slate-500 uppercase block">Giro Motor (RPM)</span>
                  <div className="font-mono text-base font-bold text-white mt-0.5">
                    {(trackerState.fonteDado === 'celular' && obdData.status !== 'conectado_bluetooth' && !trackerState.bluetoothConnected) ? (
                      <span className="text-slate-500 font-bold">--</span>
                    ) : (
                      (motorDesligadoUi || motorDesligadoCorteRef.current || (obdData.ignicao === false && obdData.rpm <= 0 && velocidade < 1.5))
                        ? 0
                        : (obdData.rpm > 0 ? obdData.rpm : (obdData.status === 'conectado_bluetooth' ? 0 : (trackerState.lastPoint?.rpm ?? 0)))
                    )}
                  </div>
                  {(trackerState.fonteDado === 'celular' && obdData.status !== 'conectado_bluetooth' && !trackerState.bluetoothConnected) && (
                    <span className="inline-block text-[8px] font-semibold text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-full mt-0.5 border border-amber-400/20">
                      Requer OBD2
                    </span>
                  )}
                </div>

                {/* Bateria / Alternador */}
                <div className="bg-slate-950/80 border border-slate-800/80 rounded-2xl p-2 text-center flex flex-col justify-between">
                  <span className="text-[9px] font-bold text-slate-500 uppercase flex items-center justify-center gap-1">
                    <Battery className="w-3 h-3 text-amber-400" /> Bateria
                  </span>
                  <div className="font-mono text-base font-bold text-cyan-400 mt-0.5">
                    {(() => {
                      if (trackerState.fonteDado === 'celular' && obdData.status !== 'conectado_bluetooth' && !trackerState.bluetoothConnected) {
                        return <span className="text-slate-500 font-bold">--</span>;
                      }
                      const motorCortadoBat = motorDesligadoUi || motorDesligadoCorteRef.current || (obdData.ignicao === false && obdData.rpm <= 0 && velocidade < 1.5);
                      if (motorCortadoBat) {
                        return '0.0 V';
                      }
                      const rpmVal = obdData.rpm > 0 ? obdData.rpm : (obdData.status === 'conectado_bluetooth' ? 0 : (trackerState.lastPoint?.rpm || 0));
                      const tensaoLida = obdData.tensaoBateria > 0 ? obdData.tensaoBateria : (trackerState.lastPoint?.tensao_bateria || 0);
                      
                      // Motor desligado (RPM = 0) ou desconectado:
                      // Reseta para 0.0 V, sinalizando visualmente que o veículo está desligado
                      if (rpmVal === 0 || obdData.status === 'desconectado') {
                        return '0.0 V';
                      }

                      return tensaoLida > 0 ? `${tensaoLida} V` : '--';
                    })()}
                  </div>
                  {(trackerState.fonteDado === 'celular' && obdData.status !== 'conectado_bluetooth' && !trackerState.bluetoothConnected) && (
                    <span className="inline-block text-[8px] font-semibold text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-full mt-0.5 border border-amber-400/20">
                      Requer OBD2
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* BOTÃO PRINCIPAL: ENCERRAR TURNO / LIBERAR CARRO */}
            <button
              id="btn-encerrar-turno"
              onClick={() => setModalConfirmarEncerramento(true)}
              disabled={encerrando}
              className="w-full py-3.5 px-5 bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 active:scale-98 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-xl shadow-rose-950/60 transition flex items-center justify-center gap-2.5 cursor-pointer"
            >
              <Power className="w-4 h-4" />
              <span>{encerrando ? 'ENCERRANDO...' : '🛑 ENCERRAR TURNO / LIBERAR CARRO'}</span>
            </button>
          </div>
        )}
      </main>

      {/* ============================================================== */}
      {/* MODAL DO SCANNER DE CÂMERA (QR CODE DA VIATURA OU CRACHÁ)      */}
      {/* ============================================================== */}
      {cameraAberta && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-sm overflow-hidden flex flex-col shadow-2xl">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">
                  {modoScanner === 'cracha' ? 'Escanear Crachá' : 'Escanear QR Code da Viatura'}
                </h3>
              </div>
              <button
                onClick={fecharScanner}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 flex flex-col items-center justify-center">
              <div 
                id="qr-reader-container" 
                className="w-full aspect-square bg-slate-950 rounded-2xl overflow-hidden border-2 border-emerald-500/50 shadow-inner"
              />
              <p className="text-[11px] text-slate-400 mt-3 text-center">
                {modoScanner === 'cracha'
                  ? 'Aponte para o QR Code impresso no crachá do condutor'
                  : 'Aponte para o adesivo no painel ou para-brisa do carro'}
              </p>

              {erroScanner && (
                <div className="mt-3 p-2.5 bg-rose-500/15 border border-rose-500/30 rounded-xl text-rose-300 text-xs text-center">
                  {erroScanner}
                </div>
              )}
            </div>

            <div className="p-3 border-t border-slate-800 bg-slate-950/80 flex items-center justify-between">
              {modoScanner === 'viatura' && (
                <button
                  type="button"
                  onClick={() => {
                    fecharScanner();
                    abrirSelecaoManual();
                  }}
                  className="text-xs text-cyan-400 hover:underline font-semibold cursor-pointer"
                >
                  Selecionar manualmente
                </button>
              )}
              <button
                type="button"
                onClick={fecharScanner}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-xs font-bold rounded-xl text-white ml-auto cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL DE SELEÇÃO MANUAL (CONTINGÊNCIA DE CÂMERA)                */}
      {/* ============================================================== */}
      {selecaoManualAberta && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-sm max-h-[85vh] flex flex-col shadow-2xl">
            <div className="p-4 border-b border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Car className="w-4 h-4 text-cyan-400" />
                  <h3 className="text-sm font-bold text-white">Selecionar Viatura</h3>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => carregarViaturasDoCondutor(motorista, motorista?.tenant_id)}
                    disabled={carregandoViaturas}
                    className="p-1.5 text-slate-400 hover:text-cyan-300 rounded-lg hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                    title="Atualizar Lista de Viaturas (Supabase / SQLite)"
                  >
                    <RefreshCw className={`w-4 h-4 ${carregandoViaturas ? 'animate-spin text-cyan-400' : ''}`} />
                  </button>
                  <button
                    onClick={() => setSelecaoManualAberta(false)}
                    className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Banner de vínculo automático quando um ELM327 conectado ainda não tem viatura associada */}
              {macPendenteVinculo && (
                <div className="p-2.5 rounded-xl bg-cyan-950/60 border border-cyan-500/40 space-y-2 text-left">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-cyan-200">
                    <Bluetooth className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span>ELM327 conectado ({macPendenteVinculo})</span>
                  </div>
                  <p className="text-[10px] text-slate-300 leading-snug">
                    Este adaptador ainda não está vinculado a uma viatura. Escolha a viatura abaixo ou escaneie o QR Code dela para salvar o vínculo automaticamente.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSelecaoManualAberta(false);
                      abrirScanner('viatura');
                    }}
                    className="w-full py-1.5 px-3 bg-cyan-600/30 hover:bg-cyan-600/40 text-cyan-100 border border-cyan-400/40 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Escanear QR Code da Viatura</span>
                  </button>
                </div>
              )}

              {/* Faixa de diagnóstico multi-tenant (prefeitura/tenant ativo e origem da lista) */}
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-950/90 border border-slate-800 text-[10px]">
                <span className="text-slate-400 truncate">
                  Entidade:{' '}
                  <strong className="text-cyan-300 font-mono">
                    {motorista?.tenant_id || activeTenant?.id || getTenantAtivoConsistente()}
                  </strong>
                </span>
                <span className="shrink-0 font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                  {origemViaturas === 'supabase'
                    ? 'Supabase'
                    : origemViaturas === 'sqlite'
                    ? 'SQLite Offline'
                    : carregandoViaturas
                    ? 'Sincronizando...'
                    : 'Sem cache'}
                </span>
              </div>
            </div>

            <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
              {carregandoViaturas && veiculosDisponiveis.length === 0 ? (
                <div className="py-8 text-center space-y-2 text-slate-400">
                  <RefreshCw className="w-6 h-6 animate-spin text-cyan-400 mx-auto" />
                  <p className="text-xs font-medium">Carregando viaturas (Supabase / SQLite)...</p>
                </div>
              ) : veiculosDisponiveis.length === 0 ? (
                <div className="py-5 text-center space-y-3">
                  <div className="p-3 bg-slate-950 border border-amber-500/30 rounded-2xl text-left space-y-1.5 text-[11px]">
                    <div className="font-bold text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>Nenhuma viatura disponível no momento</span>
                    </div>
                    <div className="text-slate-300">
                      <strong>Tenant / Prefeitura:</strong>{' '}
                      <span className="font-mono text-cyan-300">
                        {motorista?.tenant_id || activeTenant?.id || getTenantAtivoConsistente()}
                      </span>
                      {activeTenant?.nome_fantasia && String(activeTenant.id) === String(motorista?.tenant_id)
                        ? ` (${activeTenant.nome_fantasia})`
                        : ''}
                    </div>
                    <div className="text-slate-400">
                      <strong>Condutor:</strong> {motorista?.nome || 'Não identificado'}
                      {motorista?.departamento_nome ? ` • ${motorista.departamento_nome}` : ''}
                    </div>
                    <div className="text-slate-400">
                      <strong>Rede:</strong>{' '}
                      {typeof navigator !== 'undefined' && navigator.onLine ? 'Online' : 'Offline (usando cache SQLite)'}
                    </div>
                    {diagnosticoViaturasErro && (
                      <div className="text-rose-300 font-mono text-[10px] pt-1 border-t border-slate-800">
                        Detalhe: {diagnosticoViaturasErro}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => carregarViaturasDoCondutor(motorista, motorista?.tenant_id)}
                    disabled={carregandoViaturas}
                    className="w-full px-4 py-2.5 bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/40 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${carregandoViaturas ? 'animate-spin' : ''}`} />
                    <span>Atualizar Lista de Viaturas</span>
                  </button>
                </div>
              ) : (
                veiculosDisponiveis.map(v => {
                const isOcupado = (v.status_operacional === 'em_transito' || v.status_operacional === 'parado_ligado') && !!v.motorista_ativo_id && String(v.motorista_ativo_id) !== String(motorista?.id);
                const condutorNome = v.motorista_ativo_nome || 'Condutor Autorizado';
                const orgaoNome = v.departamento?.sigla || v.departamento?.nome || 'Órgão';
                const horarioSaida = v.turno_iniciado_em ? new Date(v.turno_iniciado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : 'Em trânsito';

                return (
                  <div
                    key={v.id}
                    className={`p-3 rounded-2xl border transition-all ${
                      isOcupado 
                        ? 'bg-slate-950/90 border-amber-500/40' 
                        : 'bg-slate-950 hover:bg-slate-800/80 border-slate-800 hover:border-emerald-500/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-mono text-sm font-bold text-white flex items-center gap-2">
                          <span>{v.placa}</span>
                          {isOcupado ? (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              🔒 Em Uso
                            </span>
                          ) : (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              Disponível
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400">
                          {v.marca} {v.modelo}
                        </div>
                        {v.obd_mac_bluetooth && (
                          <div className="text-[10px] font-mono text-cyan-400 mt-0.5">
                            OBD2 MAC: {v.obd_mac_bluetooth}
                          </div>
                        )}
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                        {v.tipo_fonte_rastreamento === 'obd_bluetooth' ? 'OBD2 BT' : 'GPS Mobile'}
                      </span>
                    </div>

                    {/* Card de Aviso de Viatura Ocupada */}
                    {isOcupado ? (
                      <div className="mt-2.5 p-2.5 bg-amber-950/40 border border-amber-500/30 rounded-xl text-left space-y-1">
                        <div className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span>Viatura em Uso</span>
                        </div>
                        <div className="text-[10px] text-slate-300">
                          <strong className="text-white">Condutor:</strong> {condutorNome} • <span className="text-sky-300">{orgaoNome}</span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          <strong>Saída:</strong> {horarioSaida}
                        </div>
                        <p className="text-[9px] text-amber-200/80 italic pt-0.5">
                          Aguarde a finalização da corrida pelo condutor para assumir o veículo.
                        </p>
                      </div>
                    ) : (
                      <button
                        onClick={() => assumirViaturaOperacional(v)}
                        disabled={iniciandoTurno}
                        className="mt-2.5 w-full py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>{iniciandoTurno ? 'Iniciando turno...' : 'Assumir Viatura'}</span>
                      </button>
                    )}
                  </div>
                );
              })
              )}
            </div>

            <div className="p-3 border-t border-slate-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => carregarViaturasDoCondutor(motorista, motorista?.tenant_id)}
                disabled={carregandoViaturas}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${carregandoViaturas ? 'animate-spin' : ''}`} />
                <span>Atualizar Lista de Viaturas</span>
              </button>
              <button
                type="button"
                onClick={() => setSelecaoManualAberta(false)}
                className="px-3 py-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Voltar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL EXPLICATIVO: VIATURA EM USO POR OUTRO CONDUTOR            */}
      {/* ============================================================== */}
      {modalAvisoOcupado && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-amber-500/50 rounded-3xl w-full max-w-sm p-5 space-y-4 shadow-2xl text-center">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto shadow-inner">
              <AlertTriangle className="w-7 h-7" />
            </div>

            <div>
              <h3 className="text-base font-black text-white flex items-center justify-center gap-1.5">
                <span>🔒 Viatura em Uso</span>
              </h3>
              <p className="font-mono text-sm font-bold text-amber-400 mt-1">
                {modalAvisoOcupado.veiculo.placa} - {modalAvisoOcupado.veiculo.modelo}
              </p>
            </div>

            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3 text-left text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-400">Condutor Designado:</span>
                <span className="font-bold text-white">{modalAvisoOcupado.motoristaNome}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Órgão / Secretaria:</span>
                <span className="font-bold text-sky-400">{modalAvisoOcupado.orgao}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Horário de Saída:</span>
                <span className="font-mono text-amber-300 font-bold">{modalAvisoOcupado.horaInicio}</span>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Esta viatura possui uma corrida em andamento. Aguarde a finalização da corrida pelo condutor para assumir o veículo.
            </p>

            <button
              onClick={() => setModalAvisoOcupado(null)}
              className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL DE INSTRUÇÕES DE INSTALAÇÃO PWA STANDALONE                */}
      {/* ============================================================== */}
      {modalInstrucoesInstalacao && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-sm p-6 shadow-2xl space-y-4 text-center">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto shadow-inner">
              <Smartphone className="w-7 h-7" />
            </div>

            <div>
              <h3 className="text-base font-black text-white">Instalar Frotas 360 Condutor</h3>
              <p className="text-xs text-slate-400 mt-1">
                Adicione o aplicativo ao ecrã inicial para correr em modo nativo sem a barra do navegador:
              </p>
            </div>

            <div className="bg-slate-950 rounded-2xl p-4 border border-slate-800 space-y-3 text-xs text-left">
              <div className="space-y-1">
                <span className="text-emerald-400 font-bold block">No Android / Google Chrome:</span>
                <p className="text-slate-300 text-[11px] leading-relaxed">
                  Toque nos <strong>três pontinhos (⋮)</strong> no canto superior do navegador e selecione <strong>"Instalar aplicativo"</strong> ou <strong>"Adicionar à tela inicial"</strong>.
                </p>
              </div>

              <div className="pt-2 border-t border-slate-800 space-y-1">
                <span className="text-cyan-400 font-bold block">No iPhone / Apple Safari:</span>
                <p className="text-slate-300 text-[11px] leading-relaxed">
                  Toque no botão de <strong>Compartilhar (⎋)</strong> na barra inferior do Safari e escolha a opção <strong>"Adicionar à Tela de Início" (⊞)</strong>.
                </p>
              </div>
            </div>

            <button
              onClick={() => setModalInstrucoesInstalacao(false)}
              className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {/* MODAL DE CONFIRMAÇÃO DE ENCERRAMENTO (MANTER CRACHÁ OU TROCAR) */}
      {/* ============================================================== */}
      {modalConfirmarEncerramento && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-sm p-6 shadow-2xl space-y-5 text-center">
            <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto shadow-inner">
              <Power className="w-7 h-7" />
            </div>

            <div>
              <h3 className="text-base font-black text-white">Encerrar Turno & Liberar Carro</h3>
              <p className="text-xs text-slate-400 mt-1">
                A viatura <strong className="text-white font-mono">{veiculoAtivo?.placa}</strong> será marcada como disponível no CCO.
              </p>
            </div>

            <div className="bg-slate-950 rounded-2xl p-4 border border-slate-800 space-y-3 text-xs text-left">
              <span className="text-[11px] font-bold text-slate-300 block">Como deseja prosseguir no aparelho?</span>
              
              <button
                type="button"
                onClick={() => handleEncerrarTurno(true, false)}
                disabled={encerrando}
                className="w-full py-3 px-3 bg-slate-800 hover:bg-slate-750 border border-slate-700 hover:border-emerald-500/50 rounded-xl text-left transition flex items-center justify-between group cursor-pointer"
              >
                <div>
                  <div className="font-bold text-white group-hover:text-emerald-400 text-xs">
                    Manter Meu Crachá Salvo
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Libera a viatura mas mantém {motorista?.nome} conectado
                  </div>
                </div>
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => handleEncerrarTurno(true, true)}
                disabled={encerrando}
                className="w-full py-3 px-3 bg-slate-800 hover:bg-slate-750 border border-slate-700 hover:border-rose-500/50 rounded-xl text-left transition flex items-center justify-between group cursor-pointer"
              >
                <div>
                  <div className="font-bold text-white group-hover:text-rose-400 text-xs">
                    Trocar de Condutor
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Desloga e pede novo QR Code de crachá
                  </div>
                </div>
                <LogOut className="w-4 h-4 text-rose-400 shrink-0" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setModalConfirmarEncerramento(false)}
              disabled={encerrando}
              className="w-full py-2 text-xs font-semibold text-slate-400 hover:text-white transition"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Rodapé informativo */}
      <footer className="p-3 text-center text-[10px] text-slate-600 border-t border-slate-900 bg-slate-950 space-y-1.5">
        <div>Frotas 360 CCO • Painel do Condutor Nativo • Supabase Nativo</div>
        <div className="flex items-center justify-center gap-2">
          <span className="text-[11px] text-emerald-400 font-mono font-semibold tracking-wider">
            Frotas 360 {getFullVersionString()}
          </span>
          {/* Botão 'Relógio de Diagnóstico' oculto na visualização conforme solicitação */}
        </div>
      </footer>

      {/* MODAL DE DIAGNÓSTICOS DO 'RELÓGIO' NATIVO */}
      {modalDiagnosticosAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 animate-fade-in backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-lg overflow-hidden flex flex-col shadow-2xl max-h-[85vh]">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-950">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-400">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Relógio de Diagnóstico Nativo</h3>
                  <p className="text-[10px] text-slate-400">Eventos de Tela, Doze Mode, WakeLock e Heartbeats (build-258)</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={carregarRelogioDiagnostico}
                  disabled={carregandoDiagnosticos}
                  className="p-1.5 text-slate-400 hover:text-white bg-slate-800 rounded-lg cursor-pointer"
                  title="Atualizar"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${carregandoDiagnosticos ? 'animate-spin text-amber-400' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setModalDiagnosticosAberto(false)}
                  className="p-1.5 text-slate-400 hover:text-white bg-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto space-y-2 text-xs font-mono">
              {carregandoDiagnosticos ? (
                <div className="p-8 text-center text-slate-400 text-xs">
                  <div className="inline-block animate-spin rounded-full h-6 w-6 border-b-2 border-amber-400 mb-2" />
                  <p>Lendo batimentos de diagnóstico do SQLite local...</p>
                </div>
              ) : listaDiagnosticos.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-xs">
                  <p>Nenhum batimento registrado no SQLite ainda.</p>
                  <p className="text-[10px] mt-1 text-slate-600">Inicie uma corrida para disparar o Heartbeat nativo a cada 12 segundos.</p>
                </div>
              ) : (
                listaDiagnosticos.map((rawItem: any, idx: number) => {
                const item = (typeof rawItem === 'object' && rawItem !== null) ? rawItem : {};
                const eventoTexto = typeof item.evento === 'string' ? item.evento : (typeof item.evento === 'object' ? JSON.stringify(item.evento) : String(item.evento || 'HEARTBEAT'));
                const telaLigada = Boolean(item.tela_ligada);
                const wakeLockAtivo = Boolean(item.wakelock_ativo);
                const idleMode = Boolean(item.idle_mode);
                const provedorGps = typeof item.provedor_ultimo_ponto === 'string' ? item.provedor_ultimo_ponto : (item.provedor_ultimo_ponto ? String(item.provedor_ultimo_ponto) : 'gps');
                const ageS = Number(item.ultimo_ponto_age_s ?? -1);
                const falhasWd = Number(item.contador_falhas_watchdog ?? 0);
                const criadoEmStr = typeof item.criado_em === 'string' ? item.criado_em : '';
                const horaFmt = criadoEmStr ? (criadoEmStr.split('T')[1]?.replace('Z', '') || criadoEmStr) : '--:--:--';

                return (
                  <div
                    key={item.id || idx}
                    className={`p-2.5 rounded-xl border text-[11px] space-y-1 transition ${
                      eventoTexto === 'SCREEN_OFF'
                        ? 'bg-purple-950/40 border-purple-800/60 text-purple-200'
                        : eventoTexto === 'SCREEN_ON'
                        ? 'bg-amber-950/40 border-amber-800/60 text-amber-200'
                        : 'bg-slate-950/80 border-slate-800 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold">
                      <span className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${telaLigada ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                        <span className="uppercase tracking-wider">{eventoTexto}</span>
                      </span>
                      <span className="text-[10px] text-slate-500 font-normal">{horaFmt}</span>
                    </div>

                    <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-slate-400 pt-1 border-t border-slate-800/60">
                      <div>
                        Tela: <strong className={telaLigada ? 'text-emerald-400' : 'text-rose-400'}>{telaLigada ? 'LIGADA' : 'BLOQUEADA'}</strong>
                      </div>
                      <div>
                        WakeLock: <strong className={wakeLockAtivo ? 'text-emerald-400' : 'text-rose-400'}>{wakeLockAtivo ? 'ATIVO' : 'INATIVO'}</strong>
                      </div>
                      <div>
                        Idle/Doze: <strong className={idleMode ? 'text-rose-400' : 'text-slate-200'}>{idleMode ? 'DOZE ATIVO' : 'NORMAL'}</strong>
                      </div>
                      <div>
                        Provedor GPS: <strong className="text-sky-300">{provedorGps}</strong>
                      </div>
                      <div>
                        Último Ponto: <strong className="text-slate-200">{ageS >= 0 ? `${ageS}s atrás` : 'Sem fix'}</strong>
                      </div>
                      <div>
                        Falhas Watchdog: <strong className={falhasWd > 0 ? 'text-amber-400' : 'text-emerald-400'}>{falhasWd}</strong>
                      </div>
                    </div>
                  </div>
                );
              })
              )}
            </div>

            <div className="p-3 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-[10px] text-slate-500">
              <span>Total registros: {listaDiagnosticos.length}</span>
              <button
                type="button"
                onClick={() => setModalDiagnosticosAberto(false)}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg cursor-pointer font-bold"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const CondutorPWA = PainelCondutorNativo;
export default PainelCondutorNativo;
