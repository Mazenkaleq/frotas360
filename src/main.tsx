import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';

// Proteção global na inicialização: impede que rejeições assíncronas de rede,
// permissões ou plugins nativos derrubem a WebView logo após o splash.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    console.warn('[BootGuard] Promise rejeitada capturada com segurança:', event.reason);
    event.preventDefault();
  });

  window.addEventListener('error', (event) => {
    console.warn('[BootGuard] Erro global de runtime capturado:', event.message || event.error);
  });
}

interface StartupErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class StartupErrorBoundary extends React.Component<
  { children: React.ReactNode },
  StartupErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): StartupErrorBoundaryState {
    const msg =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : 'Erro inesperado durante a inicialização.';
    return { hasError: true, errorMessage: msg };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('[StartupErrorBoundary] Falha capturada na renderização:', error, info?.componentStack);
  }

  handleRecarregar = () => {
    this.setState({ hasError: false, errorMessage: '' });
    try {
      window.location.reload();
    } catch {
      // Mantém retry interno do boundary caso reload falhe
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0b0f17] text-slate-100 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-full max-w-sm bg-slate-900 border border-slate-700/80 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 font-black text-base flex items-center justify-center mx-auto">
              F360
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-white">Inicialização Recuperada</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                O aplicativo encontrou uma oscilação na abertura (rede ou permissão) e foi protegido contra fechamento inesperado.
              </p>
              {this.state.errorMessage && (
                <p className="text-[10px] font-mono text-amber-300/80 bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-1.5 mt-2 break-words">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={this.handleRecarregar}
              className="w-full py-2.5 px-4 bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold rounded-xl transition"
            >
              Tentar Abrir Novamente
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <StartupErrorBoundary>
        <App />
      </StartupErrorBoundary>
    </StrictMode>
  );
} else {
  console.error('[BootGuard] Elemento #root não encontrado no DOM.');
}
