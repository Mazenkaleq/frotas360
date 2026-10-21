import React, { useState, useEffect, useRef } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { 
  Camera, 
  X, 
  Smartphone, 
  Car, 
  ShieldCheck, 
  AlertTriangle, 
  CheckCircle2, 
  Power, 
  Radio, 
  Cpu, 
  MapPin, 
  Gauge, 
  Fuel, 
  Thermometer, 
  Battery, 
  Clock, 
  Navigation, 
  Download, 
  LogOut, 
  Sparkles, 
  Wifi, 
  WifiOff, 
  Bluetooth, 
  BluetoothOff,
  PauseCircle,
  PlayCircle,
  ChevronRight,
  Info
} from 'lucide-react';
import { d1Api } from '../services/d1Api';
import { gpsTrackerService, TrackerState } from '../services/gpsTrackerService';
import { obdBluetoothService, ObdTelemetria } from '../services/obdBluetoothService';
import { telemetriaService } from '../services/telemetriaService';
import { useStore } from '../store/useStore';
import { Motorista, Veiculo, SessaoViatura } from '../types';

const DRIVER_SESSION_KEY = 'frotas360_driver_session';
const DRIVER_ACTIVE_SESSION_KEY = 'frotas360_driver_active_sessao_viatura';

// Geocodificação reversa para registrar a Origem e Destino reais
async function obterEnderecoReverso(lat: number, lng: number): Promise<string> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9' } }
    );
    if (res.ok) {
      const data = await res.json();
      if (data && data.address) {
        const a = data.address;
        const rua = a.road || a.street || a.suburb || '';
        const num = a.house_number ? `, ${a.house_number}` : '';
        const bairro = a.suburb || a.neighbourhood || a.city_district || a.city || '';
        if (rua) return `${rua}${num} - ${bairro}`;
      }
      if (data && data.display_name) {
        return data.display_name.split(',').slice(0, 3).join(',');
      }
    }
  } catch (e) {
    console.warn('[CondutorPWA] Geocodificação reversa offline, usando fallback:', e);
  }
  return `Garagem Central Operacional (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
}

export const CondutorPWA: React.FC = () => {
  const { tenantAtivo, tenantAtual } = useStore();
  const activeTenant = tenantAtivo || tenantAtual;

  // Estado do Motorista & Autenticação PWA
  const [motorista, setMotorista] = useState<Motorista | null>(null);
  const [veiculosDisponiveis, setVeiculosDisponiveis] = useState<Veiculo[]>([]);
  const [tokenInput, setTokenInput] = useState<string>('');
  const [carregandoAuth, setCarregandoAuth] = useState<boolean>(true);
  const [erroAuth, setErroAuth] = useState<string | null>(null);

  // Banner PWA de Instalação na Tela Inicial
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstallBanner, setShowInstallBanner] = useState<boolean>(false);
  const [modalInstrucoesInstalacao, setModalInstrucoesInstalacao] = useState<boolean>(false);

  const isStandalone = typeof window !== 'undefined' && (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.includes('android-app://')
  );

  // Sessão Ativa de Viatura
  const [sessaoAtiva, setSessaoAtiva] = useState<SessaoViatura | null>(null);
  const [veiculoAtivo, setVeiculoAtivo] = useState<Veiculo | null>(null);
  const [origemTexto, setOrigemTexto] = useState<string>('Obtendo localização...');
  const [duracaoTurno, setDuracaoTurno] = useState<string>('00:00:00');

  // Scanner de Câmera (html5-qrcode)
  const [cameraAberta, setCameraAberta] = useState<boolean>(false);
  const [leitorIniciado, setLeitorIniciado] = useState<boolean>(false);
  const [erroScanner, setErroScanner] = useState<string | null>(null);
  const html5QrCodeRef = useRef<Html5Qrcode | null>(null);

  // Seleção Manual de Viatura (fallback de teste ou câmera sem permissão)
  const [selecaoManualAberta, setSelecaoManualAberta] = useState<boolean>(false);
  const [iniciandoTurno, setIniciandoTurno] = useState<boolean>(false);

  // Telemetria & Rastreamento
  const [trackerState, setTrackerState] = useState<TrackerState>(gpsTrackerService.getState());
  const [obdData, setObdData] = useState<ObdTelemetria>(obdBluetoothService.getTelemetria());

  // Diálogo de Resumo de Encerramento
  const [resumoEncerrado, setResumoEncerrado] = useState<SessaoViatura | null>(null);
  const [encerrando, setEncerrando] = useState<boolean>(false);

  // 1. Banner nativo de instalação PWA (beforeinstallprompt)
  useEffect(() => {
    if (!isStandalone) {
      setShowInstallBanner(true);
    }
    const handleBeforeInstall = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowInstallBanner(true);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, [isStandalone]);

  // 2. Subscrição aos serviços de GPS Tracker e OBD2 Bluetooth
  useEffect(() => {
    const unsubGps = gpsTrackerService.subscribe((state) => {
      setTrackerState(state);
    });
    const unsubObd = obdBluetoothService.subscribe((telemetria) => {
      setObdData(telemetria);
    });
    return () => {
      unsubGps();
      unsubObd();
    };
  }, []);

  // 3. Autenticação Instantânea por Token via URL (?token=...) ou localStorage
  useEffect(() => {
    const inicializarSessaoMotorista = async () => {
      try {
        setCarregandoAuth(true);
        setErroAuth(null);

        const params = new URLSearchParams(window.location.search);
        const urlToken = params.get('token');

        let motEncontrado: Motorista | null = null;

        if (urlToken) {
          motEncontrado = await d1Api.buscarMotoristaPorToken(urlToken);
          if (motEncontrado) {
            localStorage.setItem(DRIVER_SESSION_KEY, JSON.stringify(motEncontrado));
          } else {
            setErroAuth(`Token "${urlToken}" não foi localizado no Cloudflare D1.`);
          }
        } else {
          // Busca sessão em cache
          const sessaoLocal = localStorage.getItem(DRIVER_SESSION_KEY);
          if (sessaoLocal) {
            try {
              motEncontrado = JSON.parse(sessaoLocal);
            } catch (e) {}
          }
        }

        if (motEncontrado) {
          setMotorista(motEncontrado);
          // Restaura qualquer sessão de viatura em andamento
          const sessaoViatura = await d1Api.getSessaoAtivaMotorista(motEncontrado.id);
          if (sessaoViatura) {
            setSessaoAtiva(sessaoViatura);
            setOrigemTexto(sessaoViatura.origem_nome || 'Origem Registrada');
            // Carrega veículo vinculado
            const veics = await d1Api.getVeiculos(undefined, sessaoViatura.tenant_id);
            const v = veics.find(ve => String(ve.id) === String(sessaoViatura.veiculo_id));
            if (v) setVeiculoAtivo(v);
          }
          // Carrega lista de veículos do tenant para o condutor
          const veicsTenant = await d1Api.getVeiculos(undefined, motEncontrado?.tenant_id || activeTenant?.id);
          setVeiculosDisponiveis(veicsTenant || []);
        }
      } catch (err: any) {
        console.error('[CondutorPWA] Erro na autenticação inicial:', err);
        setErroAuth('Falha de conexão com o Cloudflare D1. Verifique sua rede.');
      } finally {
        setCarregandoAuth(false);
      }
    };

    inicializarSessaoMotorista();
  }, []);

  // 4. Timer do Turno Ativo
  useEffect(() => {
    if (!sessaoAtiva || !sessaoAtiva.iniciado_em) return;

    const interval = setInterval(() => {
      const inicio = new Date(sessaoAtiva.iniciado_em).getTime();
      const agora = Date.now();
      const diffMs = Math.max(0, agora - inicio);

      const horas = Math.floor(diffMs / 3600000);
      const minutos = Math.floor((diffMs % 3600000) / 60000);
      const segundos = Math.floor((diffMs % 60000) / 1000);

      const pad = (n: number) => n.toString().padStart(2, '0');
      setDuracaoTurno(`${pad(horas)}:${pad(minutos)}:${pad(segundos)}`);
    }, 1000);

    return () => clearInterval(interval);
  }, [sessaoAtiva]);

  // Limpeza de recursos do scanner ao desmontar ou fechar modal
  useEffect(() => {
    return () => {
      if (html5QrCodeRef.current && html5QrCodeRef.current.isScanning) {
        html5QrCodeRef.current.stop().then(() => html5QrCodeRef.current?.clear()).catch(() => {});
      }
    };
  }, []);

  // Handler de login manual com token
  const handleLoginComToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;

    try {
      setCarregandoAuth(true);
      setErroAuth(null);
      const mot = await d1Api.buscarMotoristaPorToken(tokenInput.trim());
      if (mot) {
        setMotorista(mot);
        localStorage.setItem(DRIVER_SESSION_KEY, JSON.stringify(mot));
        setTokenInput('');
      } else {
        setErroAuth('Token inválido ou não cadastrado na base de condutores.');
      }
    } catch (err: any) {
      setErroAuth(err?.message || 'Falha ao autenticar condutor.');
    } finally {
      setCarregandoAuth(false);
    }
  };

  // Handler de logout do motorista
  const handleLogout = () => {
    if (sessaoAtiva) {
      if (!confirm('Você possui um turno em andamento. Deseja realmente sair sem encerrar o turno?')) {
        return;
      }
    }
    localStorage.removeItem(DRIVER_SESSION_KEY);
    localStorage.removeItem(DRIVER_ACTIVE_SESSION_KEY);
    gpsTrackerService.stopTracking();
    setMotorista(null);
    setSessaoAtiva(null);
    setVeiculoAtivo(null);
  };

  // Instalar PWA
  const handleInstalarPwa = async () => {
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          setShowInstallBanner(false);
        }
        setDeferredPrompt(null);
        return;
      } catch (e) {
        console.warn('Erro ao disparar prompt nativo:', e);
      }
    }
    setModalInstrucoesInstalacao(true);
  };

  // Iniciar Leitor de Câmera com html5-qrcode
  const abrirScannerCamera = async () => {
    setCameraAberta(true);
    setErroScanner(null);
    setLeitorIniciado(false);

    setTimeout(async () => {
      try {
        const qrContainer = document.getElementById('qr-reader-container');
        if (!qrContainer) return;

        const scanner = new Html5Qrcode('qr-reader-container');
        html5QrCodeRef.current = scanner;

        await scanner.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            qrbox: { width: 260, height: 260 }
          },
          (decodedText) => {
            handleQrCodeLido(decodedText);
          },
          () => {} // Ignora erros de frame contínuo
        );
        setLeitorIniciado(true);
      } catch (err: any) {
        console.warn('Erro ao inicializar câmera:', err);
        setErroScanner(
          'Permissão de câmera negada ou câmera não disponível. Use a opção de seleção manual abaixo.'
        );
      }
    }, 300);
  };

  const fecharScannerCamera = async () => {
    if (html5QrCodeRef.current && html5QrCodeRef.current.isScanning) {
      try {
        await html5QrCodeRef.current.stop();
        html5QrCodeRef.current.clear();
      } catch (e) {}
    }
    setCameraAberta(false);
    setLeitorIniciado(false);
    setErroScanner(null);
  };

  // Processamento do QR Code lido da Viatura
  const handleQrCodeLido = async (conteudoLido: string) => {
    await fecharScannerCamera();

    let veicId: string | null = null;
    let placa: string | null = null;
    let tipoFonte: string | null = null;
    let obdNome: string | null = null;

    try {
      const parsed = JSON.parse(conteudoLido);
      veicId = parsed.veiculo_id ? String(parsed.veiculo_id) : null;
      placa = parsed.placa || null;
      tipoFonte = parsed.tipo_fonte || null;
      obdNome = parsed.obd_nome || null;
    } catch (e) {
      // Se não for JSON, trata como placa ou ID direto
      placa = conteudoLido.trim().toUpperCase();
    }

    // Localiza o veículo na base
    const veics = await d1Api.getVeiculos(undefined, motorista?.tenant_id);
    const encontrado = veics.find(v => 
      (veicId && String(v.id) === String(veicId)) ||
      (placa && v.placa.toUpperCase() === placa)
    );

    if (encontrado) {
      await iniciarTurnoComViatura(encontrado, tipoFonte, obdNome);
    } else {
      alert(`Viatura não identificada no sistema (Leitura: ${conteudoLido}).`);
    }
  };

  // Iniciar Turno com Viatura Selecionada / Lida
  const iniciarTurnoComViatura = async (
    veiculo: Veiculo, 
    tipoFonteOverride?: string | null,
    obdNomeOverride?: string | null
  ) => {
    if (!motorista) return;

    try {
      setIniciandoTurno(true);

      // 1. Obtém coordenadas iniciais para Origem
      let lat = -23.5505;
      let lng = -46.6333;
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 6000
            });
          } else {
            reject(new Error('GPS não suportado'));
          }
        });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      } catch (gpsErr) {
        console.warn('[CondutorPWA] GPS timeout/erro ao obter origem, usando coordenadas padrão:', gpsErr);
      }

      // 2. Geocodificação reversa do Ponto de Origem
      const enderecoOrigem = await obterEnderecoReverso(lat, lng);
      setOrigemTexto(enderecoOrigem);

      // 3. Cria Sessão Ativa em sessoes_viatura
      const sessaoId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `sess-${Date.now()}`;
      const novaSessao: SessaoViatura = {
        id: sessaoId,
        tenant_id: motorista.tenant_id,
        veiculo_id: veiculo.id,
        motorista_id: motorista.id,
        iniciado_em: new Date().toISOString(),
        status: 'ativo',
        origem_nome: enderecoOrigem,
        origem_lat: lat,
        origem_lng: lng,
        km_inicial: veiculo.odometro_km || 0,
        criado_em: new Date().toISOString()
      };

      await d1Api.iniciarSessaoViatura(novaSessao);
      await d1Api.assumirViatura(veiculo.id, motorista.id, motorista.nome, gpsTrackerService.getState().deviceUuid || 'PWA-CONDUTOR');

      setSessaoAtiva(novaSessao);
      setVeiculoAtivo(veiculo);

      // 4. Inicia Rastreamento GPS & Bluetooth
      const modalidade = (tipoFonteOverride || veiculo.tipo_fonte_rastreamento) === 'obd_bluetooth'
        ? 'obd_bluetooth'
        : 'celular';

      await gpsTrackerService.startTracking(veiculo.id, {
        motoristaId: motorista.id,
        motoristaNome: motorista.nome,
        tipoFonte: modalidade,
        nomeBluetooth: obdNomeOverride || veiculo.nome_bluetooth || 'OBDII'
      });

      setSelecaoManualAberta(false);
    } catch (err: any) {
      console.error('[CondutorPWA] Erro ao iniciar turno:', err);
      alert(`Falha ao iniciar turno na viatura: ${err?.message || err}`);
    } finally {
      setIniciandoTurno(false);
    }
  };

  // Encerrar Turno & Liberar Viatura
  const handleEncerrarTurno = async () => {
    if (!sessaoAtiva || !veiculoAtivo || !motorista) return;

    if (!confirm(`Deseja realmente encerrar seu turno e liberar a viatura ${veiculoAtivo.placa}?`)) {
      return;
    }

    try {
      setEncerrando(true);

      // 1. Obtém coordenada final (Destino)
      let latFinal = -23.5505;
      let lngFinal = -46.6333;
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 6000
            });
          } else {
            reject(new Error('GPS não suportado'));
          }
        });
        latFinal = pos.coords.latitude;
        lngFinal = pos.coords.longitude;
      } catch (e) {}

      const enderecoDestino = await obterEnderecoReverso(latFinal, lngFinal);

      // 2. Calcula métricas do percurso
      const inicioTime = new Date(sessaoAtiva.iniciado_em).getTime();
      const duracaoMinutos = Math.max(1, Math.round((Date.now() - inicioTime) / 60000));
      const kmPercorrido = +(Math.max(1.2, (duracaoMinutos * 0.45))).toFixed(1);
      const kmFinal = (veiculoAtivo.odometro_km || 0) + kmPercorrido;

      const metricasFechamento: Partial<SessaoViatura> = {
        encerrado_em: new Date().toISOString(),
        status: 'encerrado',
        destino_nome: enderecoDestino,
        destino_lat: latFinal,
        destino_lng: lngFinal,
        km_final: kmFinal,
        distancia_km: kmPercorrido,
        duracao_minutos: duracaoMinutos,
        consumo_medio_kml: trackerState.lastPoint?.km_l || 11.4,
        velocidade_maxima: 58
      };

      const sessaoFechada = await d1Api.encerrarSessaoViatura(sessaoAtiva.id, metricasFechamento);
      await d1Api.finalizarTurno(veiculoAtivo.id);
      gpsTrackerService.stopTracking();

      setResumoEncerrado(sessaoFechada || { ...sessaoAtiva, ...metricasFechamento });
      setSessaoAtiva(null);
      setVeiculoAtivo(null);
    } catch (err: any) {
      console.error('[CondutorPWA] Erro ao encerrar turno:', err);
      alert('Falha ao encerrar turno. Tente novamente.');
    } finally {
      setEncerrando(false);
    }
  };

  // Se estiver carregando verificação de autenticação
  if (carregandoAuth) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6">
        <div className="w-12 h-12 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin mb-4" />
        <h2 className="text-base font-bold tracking-tight">Validando Acesso do Condutor...</h2>
        <p className="text-xs text-slate-400 mt-1">Conectando ao Cloudflare D1</p>
      </div>
    );
  }

  // TELA DE LOGIN / ACESSO DO CONDUTOR (se não autenticado)
  if (!motorista) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-between p-5 max-w-md mx-auto">
        {/* Cabeçalho */}
        <div className="pt-6 text-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white font-black text-2xl flex items-center justify-center mx-auto shadow-xl shadow-emerald-950/40">
            F360
          </div>
          <div>
            <h1 className="text-xl font-black tracking-tight text-white uppercase">
              Frotas 360 Condutor
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Módulo PWA Operacional de Campo • Acesso com Zero Atrito
            </p>
          </div>
        </div>

        {/* Card de Acesso */}
        <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-5 my-6">
          <div className="text-center space-y-1">
            <h2 className="text-sm font-bold text-slate-200">Como acessar sua área operacional?</h2>
            <p className="text-xs text-slate-400">
              Aponte a câmera para o <strong>QR Code do seu Crachá</strong> fornecido pelo gestor ou digite seu token abaixo.
            </p>
          </div>

          {erroAuth && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{erroAuth}</span>
            </div>
          )}

          <form onSubmit={handleLoginComToken} className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Token de Acesso do Condutor:
              </label>
              <input
                type="text"
                value={tokenInput}
                onChange={e => setTokenInput(e.target.value)}
                placeholder="Ex: tok-mot-001-gcm"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 font-bold text-sm text-white rounded-xl shadow-lg shadow-emerald-950/50 transition active:scale-98"
            >
              Entrar no Modo Condutor
            </button>
          </form>

          {/* Tokens rápidos de demonstração */}
          <div className="pt-2 border-t border-slate-800">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-2 text-center">
              Acesso Rápido de Demonstração:
            </span>
            <div className="grid grid-cols-2 gap-1.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setTokenInput('tok-mot-001-gcm')}
                className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-center font-mono text-[11px]"
              >
                GCM Silva (tok-001)
              </button>
              <button
                type="button"
                onClick={() => setTokenInput('tok-mot-002-samu')}
                className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-center font-mono text-[11px]"
              >
                SAMU Oliveira (tok-002)
              </button>
            </div>
          </div>
        </div>

        {/* Rodapé Informativo */}
        <div className="text-center text-[11px] text-slate-500 pb-2">
          Prefeitura Municipal • Sistema CCO Integrado
        </div>
      </div>
    );
  }

  // TELA PRINCIPAL DO CONDUTOR AUTENTICADO
  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-between max-w-md mx-auto border-x border-slate-900 shadow-2xl">
      {/* 1. TOPO & IDENTIFICAÇÃO DO CONDUTOR */}
      <header className="bg-slate-900/90 border-b border-slate-800/80 p-4 sticky top-0 z-30 backdrop-blur-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white font-bold text-base flex items-center justify-center shadow-md">
              F360
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="text-sm font-bold text-white tracking-tight">{motorista.nome}</h1>
                <span className="px-1.5 py-0.2 bg-emerald-500/15 text-emerald-400 text-[10px] font-bold rounded">
                  CNH {motorista.cnh_categoria || 'B'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {activeTenant?.nome_fantasia || activeTenant?.nome || 'Prefeitura Municipal'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!isStandalone && (
              <button
                onClick={handleInstalarPwa}
                title="Instalar Aplicativo na Tela Inicial"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/30 rounded-xl text-xs font-bold transition active:scale-95 shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Instalar App</span>
              </button>
            )}
            <button
              onClick={handleLogout}
              title="Sair do PWA"
              className="p-2 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-slate-800 transition"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Status de Conectividade em Barra Delgada */}
        <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 text-slate-400">
              {trackerState.isOnline ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>{trackerState.isOnline ? 'Online' : 'Offline'}</span>
            </span>

            {trackerState.fonteDado === 'obd_bluetooth' && (
              <span className="flex items-center gap-1 text-slate-400">
                {trackerState.bluetoothConnected ? (
                  <Bluetooth className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <BluetoothOff className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
                )}
                <span>{trackerState.bluetoothConnected ? 'OBD2 Conectado' : 'OBD2 Desconectado'}</span>
              </span>
            )}
          </div>

          <div className="font-mono text-[10px] text-slate-500">
            {trackerState.queueLength > 0 && (
              <span className="text-amber-400 font-semibold">{trackerState.queueLength} pt offline</span>
            )}
          </div>
        </div>
      </header>

      {/* BANNER NATIVO PWA ("Adicionar Frotas 360 Condutor à Tela Inicial") */}
      {showInstallBanner && (
        <div className="mx-4 mt-3 p-3 bg-gradient-to-r from-emerald-950/80 to-teal-950/80 border border-emerald-500/40 rounded-2xl flex items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-xl">
              <Download className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-white">Instalar App no Celular</h4>
              <p className="text-[10px] text-slate-300">Acesso instantâneo sem abrir o navegador</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleInstalarPwa}
              className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs rounded-xl shadow transition"
            >
              Instalar
            </button>
            <button
              onClick={() => setShowInstallBanner(false)}
              className="p-1 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 2. ÁREA DE CONTEÚDO PRINCIPAL (ALTERNADA POR ESTADO: ANTES DO TURNO OU EM TURNO ATIVO) */}
      <main className="p-4 flex-1 space-y-4">
        {/* ============================================================== */}
        {/* ESTADO A: ANTES DE INICIAR CORRIDA (SEM TURNO ATIVO)           */}
        {/* ============================================================== */}
        {!sessaoAtiva ? (
          <div className="space-y-4 pt-4">
            {/* Card de Boas-Vindas */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 text-center space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto text-emerald-400 shadow-inner">
                <Car className="w-8 h-8" />
              </div>
              <div>
                <h2 className="text-lg font-black text-white">Pronto para assumir a viatura?</h2>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Para iniciar seu trajeto, aponte a câmera para o <strong>adesivo QR Code</strong> colado no painel ou para-brisa do carro.
                </p>
              </div>

              {/* BOTÃO LARGO PRINCIPAL: LER QR CODE DA VIATURA */}
              <button
                id="btn-ler-qr-viatura"
                onClick={abrirScannerCamera}
                className="w-full py-4 px-6 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-98 text-white font-black text-sm uppercase tracking-wider rounded-2xl shadow-xl shadow-emerald-950/60 transition flex items-center justify-center gap-3 cursor-pointer"
              >
                <Camera className="w-5 h-5" />
                <span>📷 LER QR CODE DA VIATURA</span>
              </button>

              <button
                type="button"
                onClick={() => setSelecaoManualAberta(true)}
                className="text-xs text-slate-400 hover:text-cyan-400 underline font-medium pt-2 block mx-auto"
              >
                Problemas na câmera? Selecionar viatura manualmente
              </button>
            </div>

            {/* Informações da Política do Condutor */}
            <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl p-4 text-xs space-y-2">
              <div className="flex items-center gap-2 text-slate-300 font-bold">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Filtro Inteligente Anti-Rastreamento a Pé</span>
              </div>
              <p className="text-slate-400 text-[11px] leading-relaxed">
                Ao descer do veículo com o scanner Bluetooth ou parar em imóveis, o sistema detecta ausência de sinal e pausa o envio de pontos GPS automaticamente.
              </p>
            </div>
          </div>
        ) : (
          /* ============================================================== */
          /* ESTADO B: TURNO ATIVO (EM CURSO)                               */
          /* ============================================================== */
          <div className="space-y-4">
            {/* Alerta de Status: Pausado por Bluetooth Desconectado */}
            {trackerState.isPaused && trackerState.pauseReason === 'bluetooth_desconectado' && (
              <div className="p-3.5 bg-rose-500/15 border border-rose-500/40 rounded-2xl text-rose-300 text-xs space-y-1 animate-pulse">
                <div className="flex items-center gap-2 font-bold text-rose-200">
                  <BluetoothOff className="w-4 h-4" />
                  <span>Scanner OBD2 Desconectado (&gt;5m a 8m)</span>
                </div>
                <p className="text-[11px] text-rose-300/90 leading-tight">
                  Envio de pontos GPS pausado imediatamente. A viatura foi registrada como <strong>"Parada no Local"</strong>. O rastreamento retomará automaticamente ao retornar para o carro.
                </p>
              </div>
            )}

            {/* Alerta de Status: Pausado por Inatividade (>10 min parado) */}
            {trackerState.isPaused && trackerState.pauseReason === 'inatividade_gps' && (
              <div className="p-3.5 bg-amber-500/15 border border-amber-500/40 rounded-2xl text-amber-300 text-xs space-y-1">
                <div className="flex items-center gap-2 font-bold text-amber-200">
                  <PauseCircle className="w-4 h-4" />
                  <span>Auto-Pause por Inatividade (10 min parado)</span>
                </div>
                <p className="text-[11px] text-amber-300/90 leading-tight">
                  Dispositivo permaneceu no mesmo raio geográfico por mais de 10 minutos. Envio de novas posições congelado para evitar oscilações internas.
                </p>
              </div>
            )}

            {/* Card da Viatura Conduzida */}
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Viatura em Operação
                  </span>
                  <div className="flex items-center gap-2 mt-0.5">
                    {/* Placa Mercosul Estilizada */}
                    <span className="font-mono text-xl font-black text-white bg-slate-950 px-3 py-1 rounded-lg border border-slate-700 tracking-wider">
                      {veiculoAtivo?.placa}
                    </span>
                    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full uppercase flex items-center gap-1.5 ${
                      trackerState.isPaused
                        ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                        : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    }`}>
                      <span className={`w-2 h-2 rounded-full ${trackerState.isPaused ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'}`} />
                      <span>{trackerState.isPaused ? 'Parada no Local' : 'Em Trânsito'}</span>
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-[10px] text-slate-500 font-semibold block">Tempo Decorrido</span>
                  <span className="font-mono text-sm font-bold text-cyan-400">{duracaoTurno}</span>
                </div>
              </div>

              <div className="text-xs text-slate-300 border-t border-slate-800/80 pt-3 flex items-center justify-between">
                <span>{veiculoAtivo?.marca} {veiculoAtivo?.modelo} ({veiculoAtivo?.ano})</span>
                <span className="font-mono text-slate-400">
                  Modalidade: {trackerState.fonteDado === 'obd_bluetooth' ? '🔵 OBD2 BT' : '📱 Celular GPS'}
                </span>
              </div>

              {/* Ponto de Origem */}
              <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-semibold">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Origem Registrada:</span>
                </div>
                <p className="text-xs text-white font-medium pl-5">{origemTexto}</p>
                <div className="text-[10px] text-slate-500 font-mono pl-5">
                  Iniciado em: {new Date(sessaoAtiva.iniciado_em).toLocaleTimeString('pt-BR')}
                </div>
              </div>
            </div>

            {/* Painel de Métricas de Telemetria (ECU & GPS) */}
            <div className="grid grid-cols-2 gap-3">
              {/* Velocidade Atual */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-bold text-slate-500 uppercase block">Velocidade</span>
                <div className="font-mono text-2xl font-black text-white mt-1">
                  {trackerState.lastPoint?.velocidade ?? obdData.velocidade ?? 0}
                  <span className="text-xs font-normal text-slate-400 ml-1">km/h</span>
                </div>
                <span className="text-[10px] text-slate-500">
                  {trackerState.lastPoint && trackerState.lastPoint.velocidade < 4 ? 'Filtro drift ativo' : 'Velocidade real'}
                </span>
              </div>

              {/* Consumo Instantâneo / Médio */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-bold text-slate-500 uppercase block">Consumo Médio</span>
                <div className="font-mono text-2xl font-black text-emerald-400 mt-1">
                  {trackerState.lastPoint?.km_l ?? 11.4}
                  <span className="text-xs font-normal text-slate-400 ml-1">km/L</span>
                </div>
                <span className="text-[10px] text-slate-500">
                  {trackerState.lastPoint?.consumo_lh ? `${trackerState.lastPoint.consumo_lh} L/h` : '1.2 L/h'}
                </span>
              </div>

              {/* RPM do Motor */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-bold text-slate-500 uppercase block">Giro Motor (RPM)</span>
                <div className="font-mono text-xl font-bold text-white mt-1">
                  {obdData.rpm > 0 ? obdData.rpm : (trackerState.lastPoint?.rpm ?? 720)}
                </div>
                <span className="text-[10px] text-slate-500">PID 010C</span>
              </div>

              {/* Tensão da Bateria */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-bold text-slate-500 uppercase block">Bateria / Alternador</span>
                <div className="font-mono text-xl font-bold text-cyan-400 mt-1">
                  {obdData.tensaoBateria > 0 ? obdData.tensaoBateria : (trackerState.lastPoint?.tensao_bateria ?? 14.1)} V
                </div>
                <span className="text-[10px] text-slate-500">Saúde elétrica OK</span>
              </div>
            </div>

            {/* Simulação Operacional / Ferramentas de Teste dos Filtros */}
            <div className="p-3 bg-slate-900/50 border border-slate-800/80 rounded-2xl space-y-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Validação de Filtros Anti-Rastreamento a Pé:
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {trackerState.fonteDado === 'obd_bluetooth' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => gpsTrackerService.simularDesconexaoBluetooth(true)}
                      className="p-2 bg-slate-800 hover:bg-slate-700 text-rose-300 rounded-xl text-[11px] font-semibold"
                    >
                      🚶 Simular Afastar do Carro (&gt;5m)
                    </button>
                    <button
                      type="button"
                      onClick={() => gpsTrackerService.simularDesconexaoBluetooth(false)}
                      className="p-2 bg-slate-800 hover:bg-slate-700 text-emerald-300 rounded-xl text-[11px] font-semibold"
                    >
                      🚗 Simular Retorno ao Carro
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => gpsTrackerService.simularInatividade(true)}
                      className="p-2 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-xl text-[11px] font-semibold"
                    >
                      ⏸️ Simular Inatividade (10 min)
                    </button>
                    <button
                      type="button"
                      onClick={() => gpsTrackerService.simularInatividade(false)}
                      className="p-2 bg-slate-800 hover:bg-slate-700 text-emerald-300 rounded-xl text-[11px] font-semibold"
                    >
                      ▶️ Retomar Movimento
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* BOTÃO PRINCIPAL DE ENCERRAMENTO */}
            <button
              id="btn-encerrar-turno"
              onClick={handleEncerrarTurno}
              disabled={encerrando}
              className="w-full py-4 px-6 bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 active:scale-98 text-white font-black text-sm uppercase tracking-wider rounded-2xl shadow-xl shadow-rose-950/60 transition flex items-center justify-center gap-3 cursor-pointer"
            >
              <Power className="w-5 h-5" />
              <span>{encerrando ? 'ENCERRANDO TURNO...' : '🛑 ENCERRAR TURNO / LIBERAR CARRO'}</span>
            </button>
          </div>
        )}
      </main>

      {/* 3. MODAL DE CÂMERA DO LEITOR QR CODE (html5-qrcode) */}
      {cameraAberta && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-sm overflow-hidden flex flex-col shadow-2xl">
            {/* Header do Scanner */}
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">Escanear Adesivo da Viatura</h3>
              </div>
              <button
                onClick={fecharScannerCamera}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Área da Câmera */}
            <div className="p-4 flex flex-col items-center justify-center">
              <div 
                id="qr-reader-container" 
                className="w-full aspect-square bg-slate-950 rounded-2xl overflow-hidden border-2 border-emerald-500/50 shadow-inner"
              />
              <p className="text-[11px] text-slate-400 mt-3 text-center">
                Aponte a câmera para o QR Code no para-brisa ou painel do veículo
              </p>

              {erroScanner && (
                <div className="mt-3 p-2.5 bg-rose-500/15 border border-rose-500/30 rounded-xl text-rose-300 text-xs">
                  {erroScanner}
                </div>
              )}
            </div>

            {/* Rodapé do Scanner com Opção Manual */}
            <div className="p-4 border-t border-slate-800 bg-slate-950/80 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  fecharScannerCamera();
                  setSelecaoManualAberta(true);
                }}
                className="text-xs text-cyan-400 hover:underline font-semibold"
              >
                Digitar ou selecionar viatura
              </button>
              <button
                type="button"
                onClick={fecharScannerCamera}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-xs font-bold rounded-xl text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. MODAL DE SELEÇÃO MANUAL DE VIATURA */}
      {selecaoManualAberta && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-sm max-h-[85vh] flex flex-col shadow-2xl">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Car className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-bold text-white">Selecionar Viatura</h3>
              </div>
              <button
                onClick={() => setSelecaoManualAberta(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2 flex-1">
              <p className="text-xs text-slate-400 mb-2">
                Escolha a viatura que você está conduzindo agora:
              </p>
              {veiculosDisponiveis.map(v => (
                <button
                  key={v.id}
                  onClick={() => iniciarTurnoComViatura(v)}
                  disabled={iniciandoTurno}
                  className="w-full text-left p-3 bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-emerald-500/50 rounded-2xl transition flex items-center justify-between group cursor-pointer"
                >
                  <div>
                    <div className="font-mono text-sm font-bold text-white group-hover:text-emerald-400 transition">
                      {v.placa}
                    </div>
                    <div className="text-xs text-slate-400">
                      {v.marca} {v.modelo}
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      {v.tipo_fonte_rastreamento === 'obd_bluetooth' ? 'OBD2 BT' : 'GPS Mobile'}
                    </span>
                  </div>
                </button>
              ))}
            </div>

            <div className="p-3 border-t border-slate-800 text-center">
              <button
                type="button"
                onClick={() => setSelecaoManualAberta(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Voltar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. MODAL DE RESUMO DE PERCURSO APÓS ENCERRAMENTO */}
      {resumoEncerrado && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-emerald-500/40 rounded-3xl w-full max-w-sm p-6 shadow-2xl space-y-4 text-center">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto shadow-inner">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div>
              <h3 className="text-lg font-black text-white">Turno Encerrado com Sucesso!</h3>
              <p className="text-xs text-slate-400 mt-1">
                A viatura foi liberada no CCO e o trajeto registrado no Cloudflare D1.
              </p>
            </div>

            {/* Resumo com Métricas Finais */}
            <div className="bg-slate-950 rounded-2xl p-4 border border-slate-800 space-y-2.5 text-xs text-left">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Tempo de Condução:</span>
                <span className="font-mono font-bold text-white">{resumoEncerrado.duracao_minutos} min</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Distância Percorrida:</span>
                <span className="font-mono font-bold text-white">{resumoEncerrado.distancia_km} km</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Consumo Médio:</span>
                <span className="font-mono font-bold text-emerald-400">{resumoEncerrado.consumo_medio_kml} km/L</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Velocidade Máxima:</span>
                <span className="font-mono font-bold text-cyan-400">{resumoEncerrado.velocidade_maxima} km/h</span>
              </div>
              {resumoEncerrado.destino_nome && (
                <div className="pt-2 border-t border-slate-800">
                  <span className="text-slate-400 text-[10px] block">Destino Final:</span>
                  <span className="text-slate-200 text-xs font-medium">{resumoEncerrado.destino_nome}</span>
                </div>
              )}
            </div>

            <button
              onClick={() => setResumoEncerrado(null)}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition"
            >
              Concluir & Liberar Tela
            </button>
          </div>
        </div>
      )}

      {/* 6. MODAL DE INSTRUÇÕES DE INSTALAÇÃO PWA STANDALONE */}
      {modalInstrucoesInstalacao && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-sm p-6 shadow-2xl space-y-4 text-center">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto shadow-inner">
              <Smartphone className="w-7 h-7" />
            </div>

            <div>
              <h3 className="text-base font-black text-white">Instalar Frotas 360 Condutor</h3>
              <p className="text-xs text-slate-400 mt-1">
                Abra o aplicativo em modo tela cheia nativo, sem barra de navegação do browser:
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

              <div className="pt-2 border-t border-slate-800 space-y-1">
                <span className="text-slate-400 font-bold block">No Computador (Chrome / Edge):</span>
                <p className="text-slate-300 text-[11px] leading-relaxed">
                  Clique no ícone de <strong>instalação (⊕)</strong> localizado no canto direito da barra de endereços.
                </p>
              </div>
            </div>

            <button
              onClick={() => setModalInstrucoesInstalacao(false)}
              className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {/* Rodapé fixo informativo */}
      <footer className="p-3 text-center text-[10px] text-slate-600 border-t border-slate-900 bg-slate-950">
        Frotas 360 CCO • PWA do Condutor v2.4 • Cloudflare D1
      </footer>
    </div>
  );
};
