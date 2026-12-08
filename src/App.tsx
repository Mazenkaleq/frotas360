import React, { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { APP_BUILD_ID } from './version';
import { ThemeProvider } from './context/ThemeContext';
import { useStore } from './store/useStore';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { Dashboard } from './pages/Dashboard';
import { MatrizRBAC } from './pages/MatrizRBAC';
import { ParametrizacaoVisual } from './pages/ParametrizacaoVisual';
import { Veiculos } from './pages/Veiculos';
import { Departamentos } from './pages/Departamentos';
import { Pessoas } from './pages/Pessoas';
import { Tenants } from './pages/Tenants';
import { Alertas } from './pages/Alertas';
import { HistoricoRotas } from './pages/HistoricoRotas';
import { Dispositivos } from './pages/Dispositivos';
import { usePermission } from './hooks/usePermission';
import { ModuloChave } from './types';
import { Login } from './pages/Login';
import { PainelCondutorNativo } from './pages/PainelCondutorNativo';
import { AgenteOBD4G } from './pages/AgenteOBD4G';
import { obdBluetoothService } from './services/obdBluetoothService';
import { fleetDatabaseRouter } from './services/fleetDatabaseRouter';

function isNativeCapacitorSafe(): boolean {
  try {
    return typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function lerSessionStorageSeguro(chave: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return window.sessionStorage.getItem(chave);
  } catch {
    return null;
  }
}

export function useSilentAutoUpdate() {
  useEffect(() => {
    async function checkVersion() {
      try {
        // No APK nativo, desativa auto-reload web agressivo para evitar loop na splash screen
        if (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform()) {
          return;
        }

        // Busca com timestamp para impedir qualquer cache de WebView ou proxy
        const res = await fetch(`https://frotas360.vercel.app/version.json?nocache=${Date.now()}`, {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' }
        });

        if (!res.ok) return;
        const data = await res.json();

        if (data && data.build && data.build !== APP_BUILD_ID) {
          console.warn(`[AutoUpdate] Versão defasada detectada: local=${APP_BUILD_ID}, nuvem=${data.build}. Atualizando silenciosamente...`);

          // Limpa caches do Service Worker e navegador se disponíveis
          if ('caches' in window) {
            const cacheKeys = await window.caches.keys();
            await Promise.all(cacheKeys.map(key => window.caches.delete(key)));
          }

          // Força recarregamento limpo sem cache
          window.location.reload();
        }
      } catch (err) {
        console.error('[AutoUpdate] Falha ao verificar versão remota:', err);
      }
    }

    checkVersion();
  }, []);
}

const AppContent: React.FC = () => {
  const { inicializar, carregandoDados, modoTelao, usuarioAtual } = useStore();
  const [paginaAtiva, setPaginaAtiva] = useState<string>('dashboard');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);

  useEffect(() => {
    let montado = true;

    // 1. Inicializa camadas de banco (SQLite offline + Supabase) de forma segura e não-bloqueante
    fleetDatabaseRouter.inicializarCamadasBanco().catch((err) => {
      console.warn('[App Boot] Falha não-fatal ao aquecer SQLite/Router:', err);
    });

    // 2. Inicializa estado global protegido contra queda de rede ou timeout na abertura
    Promise.resolve(inicializar()).catch((err) => {
      console.warn('[App Boot] Falha não-fatal na inicialização da store:', err);
    });

    // 3. No ambiente móvel/APK ou PWA condutor, inicia serviços de hardware de forma segura e adiada
    //    para não conflitar com a tela de splash nem disparar SecurityException antes das permissões Android 12+.
    const isNativePlatform = isNativeCapacitorSafe();
    const isRotaCondutor = typeof window !== 'undefined' && (
      window.location.pathname.startsWith('/condutor') ||
      window.location.pathname.startsWith('/motorista') ||
      isNativePlatform
    );

    let bootHardwareTimer: ReturnType<typeof setTimeout> | null = null;

    if (isRotaCondutor) {
      bootHardwareTimer = setTimeout(() => {
        if (!montado) return;

        try {
          console.log('[App Boot] Iniciando monitor autônomo de OBD2 Bluetooth com guarda de permissão...');
          obdBluetoothService.iniciarRetryLoopAutonomo();
        } catch (obdErr) {
          console.warn('[App Boot] Aviso ao iniciar retry loop OBD2:', obdErr);
        }

        // Solicitação leve e tolerante a falhas de GPS/Notificações (câmera é solicitada sob demanda ao abrir o scanner)
        const solicitarPermissoesBasicas = async () => {
          try {
            if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
              navigator.geolocation.getCurrentPosition(
                () => console.log('[Permissoes] GPS autorizado com sucesso.'),
                (err) => console.debug('[Permissoes] GPS status:', err?.message),
                { enableHighAccuracy: false, timeout: 5000, maximumAge: 30000 }
              );
            }

            if (
              !isNativePlatform &&
              typeof window !== 'undefined' &&
              'Notification' in window &&
              Notification.permission === 'default'
            ) {
              await Notification.requestPermission().catch(() => {});
            }
          } catch (e) {
            console.debug('[Permissoes] Solicitação inicial concluída com ressalvas:', e);
          }
        };

        solicitarPermissoesBasicas().catch(() => {});
      }, isNativePlatform ? 1600 : 400);
    }

    return () => {
      montado = false;
      if (bootHardwareTimer) clearTimeout(bootHardwareTimer);
    };
  }, []);

  // Mapeamento de permissão para garantir que o usuário não fique preso em tela bloqueada
  const mapPaginaParaModulo: Record<string, ModuloChave> = {
    dashboard: 'painel_cco',
    veiculos: 'veiculos',
    departamentos: 'secretarias',
    pessoas: 'motoristas',
    tenants: 'tenants',
    dispositivos: 'dispositivos',
    historico: 'rotas',
    alertas: 'alertas',
    parametrizacao: 'parametrizacao',
    rbac: 'rbac'
  };

  const isSuper = Boolean(
    usuarioAtual?.perfil === 'superadmin' ||
    usuarioAtual?.is_superadmin === 1 ||
    usuarioAtual?.is_superadmin === true ||
    usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com'
  );

  const ROTAS_SUPERADMIN = ['tenants', 'rbac', 'parametrizacao'];

  const moduloAtual = mapPaginaParaModulo[paginaAtiva] || 'painel_cco';
  const permissaoModulo = usePermission(moduloAtual, 'pode_ver');
  const podeVerMotoristas = usePermission('motoristas', 'pode_ver');
  const podeVerUsuarios = usePermission('usuarios', 'pode_ver');

  let podeVerPaginaAtual = false;
  if (ROTAS_SUPERADMIN.includes(paginaAtiva)) {
    podeVerPaginaAtual = isSuper;
  } else if (paginaAtiva === 'pessoas') {
    podeVerPaginaAtual = isSuper || podeVerMotoristas || podeVerUsuarios;
  } else {
    podeVerPaginaAtual = isSuper || permissaoModulo;
  }

  // Se o perfil ativo não tiver permissão para a tela atual, redireciona para a primeira tela permitida
  useEffect(() => {
    if (!podeVerPaginaAtual && !carregandoDados) {
      if (paginaAtiva !== 'dashboard') {
        setPaginaAtiva('dashboard');
      }
    }
  }, [podeVerPaginaAtual, carregandoDados, paginaAtiva]);

  const renderPagina = () => {
    switch (paginaAtiva) {
      case 'dashboard':
        return <Dashboard />;
      case 'veiculos':
        return <Veiculos />;
      case 'departamentos':
        return <Departamentos />;
      case 'pessoas':
        return <Pessoas />;
      case 'tenants':
        return isSuper ? <Tenants /> : <Dashboard />;
      case 'dispositivos':
        return <Dispositivos />;
      case 'historico':
        return <HistoricoRotas />;
      case 'alertas':
        return <Alertas />;
      case 'parametrizacao':
        return isSuper ? <ParametrizacaoVisual /> : <Dashboard />;
      case 'rbac':
        return isSuper ? <MatrizRBAC /> : <Dashboard />;
      case 'condutor':
      case 'motorista':
        return <PainelCondutorNativo />;
      default:
        return <Dashboard />;
    }
  };

  // ROTA /agente-obd4g: Suporte e Check-in para rastreadores OBD2 4G (SinoTrack ST-902L)
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/agente-obd4g')) {
    return <AgenteOBD4G />;
  }

  // Rota direta do Condutor (Acesso via Token/Crachá)
  if (typeof window !== 'undefined' && (window.location.pathname.startsWith('/condutor') || window.location.pathname.startsWith('/motorista'))) {
    return <PainelCondutorNativo />;
  }

  // MODO NATIVO CAPACITOR (APK ANDROID):
  // O APK é o cockpit operacional nativo do condutor com Bluetooth Serial SPP
  const isNative = isNativeCapacitorSafe();
  const querLoginAdmin =
    typeof window !== 'undefined' &&
    (window.location.pathname === '/login' ||
      window.location.search.includes('admin=true') ||
      lerSessionStorageSeguro('frotas360_acesso_admin') === '1');

  if (isNative && !querLoginAdmin && !usuarioAtual) {
    return <PainelCondutorNativo />;
  }

  if (carregandoDados) {
    return (
      <div className="min-h-screen bg-[#0b0f17] flex flex-col items-center justify-center space-y-4">
        <div className="relative">
          <div className="w-14 h-14 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
          <div className="absolute inset-0 flex items-center justify-center text-xs font-mono font-bold text-sky-400">
            360
          </div>
        </div>
        <div className="text-center space-y-1">
          <h2 className="text-white font-bold text-lg tracking-tight">Frotas 360 CCO</h2>
          <p className="text-xs text-slate-500 font-mono">Conectando ao Supabase Nativo & Telemetria...</p>
        </div>
      </div>
    );
  }

  // Se a rota for /login ou não houver usuário autenticado, exibe a tela de login
  if (window.location.pathname === '/login' || !usuarioAtual) {
    return <Login />;
  }

  // No modo Telão TV CCO em tela cheia, remove navegações e ocupa 100% da viewport
  if (modoTelao) {
    return (
      <main className="w-screen h-screen overflow-hidden bg-[#0b0f17]">
        <Dashboard />
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0f17] text-slate-100 flex flex-col font-sans selection:bg-brand-primary/30 selection:text-brand-primary-light">
      {/* Sidebar Desktop */}
      <Sidebar
        paginaAtiva={paginaAtiva}
        setPaginaAtiva={setPaginaAtiva}
        isOpenMobile={isMobileMenuOpen}
        setIsOpenMobile={setIsMobileMenuOpen}
      />

      {/* Conteúdo Principal com Offset da Sidebar */}
      <div className="lg:pl-72 flex-1 flex flex-col min-w-0 pb-16 lg:pb-0">
        <Topbar
          onToggleMobileMenu={() => setIsMobileMenuOpen(true)}
          paginaAtiva={paginaAtiva}
          setPaginaAtiva={setPaginaAtiva}
        />

        <main className="flex-1 p-4 md:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {renderPagina()}
        </main>

        {/* Bottom Navigation para Mobile PWA */}
        <MobileBottomNav
          paginaAtiva={paginaAtiva}
          setPaginaAtiva={setPaginaAtiva}
        />
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  useSilentAutoUpdate();

  return (
    <ThemeProvider>
      <AppContent />
    </ThemeProvider>
  );
};

export default App;
