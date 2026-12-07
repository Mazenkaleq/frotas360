import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { 
  X, 
  Printer, 
  Copy, 
  Check, 
  Smartphone, 
  ShieldCheck, 
  User, 
  CreditCard,
  Building,
  Download,
  Cpu,
  AlertTriangle
} from 'lucide-react';
import { Motorista } from '../types';
import { useStore } from '../store/useStore';
import { APP_VERSION, APP_BUILD_ID, getFullVersionString } from '../version';

interface QRCodeMotoristaModalProps {
  isOpen: boolean;
  onClose: () => void;
  motorista: Motorista | null;
}

const CAMINHO_APK_LOCAL = 'android\\app\\build\\outputs\\apk\\debug\\app-debug.apk';

type StatusReleaseApk = 'verificando' | 'disponivel' | 'indisponivel' | 'desconhecido';

function normalizarUrlHttpSegura(raw: unknown, origin: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `${origin}${trimmed}`;
  return '';
}

function extrairInfoGithubRelease(url: string): { owner: string; repo: string; tag: string; assetName: string } | null {
  const match = url.trim().match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^?#]+)/i);
  if (!match) return null;
  return {
    owner: match[1],
    repo: match[2],
    tag: decodeURIComponent(match[3]),
    assetName: decodeURIComponent(match[4])
  };
}

async function verificarDisponibilidadeApk(url: string): Promise<StatusReleaseApk> {
  if (!url || !/^https?:\/\//i.test(url)) return 'indisponivel';

  const ghInfo = extrairInfoGithubRelease(url);
  if (ghInfo) {
    try {
      const apiUrl = `https://api.github.com/repos/${ghInfo.owner}/${ghInfo.repo}/releases/tags/${encodeURIComponent(ghInfo.tag)}`;
      const res = await fetch(apiUrl, {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store'
      });
      if (res.status === 404) return 'indisponivel';
      if (res.ok) {
        const data = await res.json();
        const assets = Array.isArray(data?.assets) ? data.assets : [];
        const assetEncontrado = assets.some(
          (a: any) => typeof a?.name === 'string' && a.name.toLowerCase() === ghInfo.assetName.toLowerCase()
        );
        return assetEncontrado ? 'disponivel' : 'indisponivel';
      }
      return 'desconhecido';
    } catch {
      return 'desconhecido';
    }
  }

  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    if (res.ok) return 'disponivel';
    if (res.status === 404 || res.status === 410) return 'indisponivel';
    return 'desconhecido';
  } catch {
    return 'desconhecido';
  }
}

export const QRCodeMotoristaModal: React.FC<QRCodeMotoristaModalProps> = ({
  isOpen,
  onClose,
  motorista
}) => {
  const { tenantAtivo, tenantAtual, departamentos } = useStore();
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>('');
  const [qrCodeCrachaDataUrl, setQrCodeCrachaDataUrl] = useState<string>('');
  const [copiado, setCopiado] = useState(false);
  const [tokenCopiado, setTokenCopiado] = useState(false);
  const [caminhoLocalCopiado, setCaminhoLocalCopiado] = useState(false);
  const [statusRelease, setStatusRelease] = useState<StatusReleaseApk>('verificando');
  const [tagRelease, setTagRelease] = useState<string>(`v${APP_VERSION}-${APP_BUILD_ID}`);
  const [usandoFallbackAlternativo, setUsandoFallbackAlternativo] = useState(false);
  const [avisoCliqueIndisponivel, setAvisoCliqueIndisponivel] = useState(false);

  const defaultApkUrl = `https://github.com/Mazenkaleq/frotas360/releases/download/v${APP_VERSION}-${APP_BUILD_ID}/frotas360.apk`;
  const [urlDownloadApk, setUrlDownloadApk] = useState<string>(defaultApkUrl);

  const activeTenant = tenantAtivo || tenantAtual;
  const token = motorista?.token_acesso || (motorista as any)?.token || (motorista?.id ? `tok-${motorista.id}` : '');
  
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://frotas360.vercel.app';
  // Mantém estritamente URL HTTP(S) no QR Code (nunca file://)
  const urlAtual = /^https?:\/\//i.test(urlDownloadApk) ? urlDownloadApk : defaultApkUrl;
  const urlCrachaAcesso = token ? `${origin}/condutor?token=${encodeURIComponent(token)}` : '';

  const depto = departamentos.find(d => String(d.id) === String(motorista?.departamento_id));

  useEffect(() => {
    if (!isOpen) return;
    let ativo = true;
    setStatusRelease('verificando');
    setUsandoFallbackAlternativo(false);
    setAvisoCliqueIndisponivel(false);

    const carregarEVerificarApk = async () => {
      let urlPrincipal = defaultApkUrl;
      let urlFallback = '';
      let tagDetectada = `v${APP_VERSION}-${APP_BUILD_ID}`;

      try {
        const res = await fetch(`/version.json?nocache=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          const apkUrlRemota = normalizarUrlHttpSegura(data?.apkUrl, origin);
          const apkFallbackRemota = normalizarUrlHttpSegura(data?.apkFallbackUrl, origin);
          if (apkUrlRemota) {
            urlPrincipal = apkUrlRemota;
          }
          if (apkFallbackRemota) {
            urlFallback = apkFallbackRemota;
          }
          if (data?.version && data?.build) {
            tagDetectada = `v${data.version}-${data.build}`;
          }
        }
      } catch {
        // Mantém fallback derivado de APP_VERSION e APP_BUILD_ID
      }

      const ghInfo = extrairInfoGithubRelease(urlPrincipal);
      if (ghInfo?.tag) {
        tagDetectada = ghInfo.tag;
      }

      if (!ativo) return;
      setUrlDownloadApk(urlPrincipal);
      setTagRelease(tagDetectada);

      const statusPrincipal = await verificarDisponibilidadeApk(urlPrincipal);
      if (!ativo) return;

      if (statusPrincipal === 'disponivel') {
        setUsandoFallbackAlternativo(false);
        setStatusRelease('disponivel');
        return;
      }

      if (statusPrincipal === 'indisponivel' && urlFallback && urlFallback !== urlPrincipal) {
        const statusFallback = await verificarDisponibilidadeApk(urlFallback);
        if (!ativo) return;
        if (statusFallback !== 'indisponivel') {
          setUrlDownloadApk(urlFallback);
          setUsandoFallbackAlternativo(true);
          setStatusRelease(statusFallback);
          return;
        }
      }

      setUsandoFallbackAlternativo(false);
      setStatusRelease(statusPrincipal);
    };

    carregarEVerificarApk();

    return () => {
      ativo = false;
    };
  }, [isOpen, defaultApkUrl, origin]);

  useEffect(() => {
    if (isOpen && motorista) {
      QRCode.toDataURL(urlAtual, {
        width: 280,
        margin: 2,
        color: {
          dark: '#042f2e',
          light: '#ffffff'
        }
      })
      .then(url => setQrCodeDataUrl(url))
      .catch(err => console.error('Erro ao gerar QR Code de download do APK:', err));

      if (urlCrachaAcesso) {
        QRCode.toDataURL(urlCrachaAcesso, {
          width: 280,
          margin: 2,
          color: {
            dark: '#0f172a',
            light: '#ffffff'
          }
        })
        .then(url => setQrCodeCrachaDataUrl(url))
        .catch(err => console.error('Erro ao gerar QR Code do crachá:', err));
      } else {
        setQrCodeCrachaDataUrl('');
      }
    }
  }, [isOpen, motorista, token, urlAtual, urlCrachaAcesso]);

  if (!isOpen || !motorista) return null;

  const handleCopiarLink = async () => {
    try {
      await navigator.clipboard.writeText(urlAtual);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch (e) {
      console.warn('Falha ao copiar link:', e);
    }
  };

  const handleCopiarToken = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setTokenCopiado(true);
      setTimeout(() => setTokenCopiado(false), 2500);
    } catch (e) {
      console.warn('Falha ao copiar token:', e);
    }
  };

  const handleCopiarCaminhoLocal = async () => {
    try {
      await navigator.clipboard.writeText(CAMINHO_APK_LOCAL);
      setCaminhoLocalCopiado(true);
      setTimeout(() => setCaminhoLocalCopiado(false), 2500);
    } catch (e) {
      console.warn('Falha ao copiar caminho local do APK:', e);
    }
  };

  const handleCliqueDownloadApk = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (statusRelease === 'indisponivel') {
      e.preventDefault();
      setAvisoCliqueIndisponivel(true);
    }
  };

  const handleImprimir = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div 
        className="relative w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header (Não impresso) */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60 print:hidden">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-teal-500/10 text-teal-400 border border-teal-500/20 rounded-xl">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">Instalação do Aplicativo Nativo</h3>
              <p className="text-xs text-slate-400">APK Android Nativo Zero-Touch • Bluetooth OBD2</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Faixa de Informação do APK Nativo (print:hidden) */}
        <div className="px-6 py-3 bg-slate-950/40 border-b border-slate-800/80 flex items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2 text-xs text-teal-300 font-semibold">
            <Cpu className="w-4 h-4 text-teal-400 shrink-0" />
            <span>Instalação APK Android Nativo (SPP / Bluetooth OBD2)</span>
          </div>

          <a
            href={urlAtual}
            onClick={handleCliqueDownloadApk}
            target="_blank"
            rel="noopener noreferrer"
            download="frotas360.apk"
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition shrink-0 border ${
              statusRelease === 'indisponivel'
                ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
            }`}
            title={
              statusRelease === 'indisponivel'
                ? `Release ${tagRelease} ainda não publicada no GitHub Releases`
                : 'Download direto do arquivo frotas360.apk'
            }
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Baixar APK (SPP)</span>
          </a>
        </div>

        {/* Aviso claro quando a release ainda não estiver publicada no GitHub Releases (404) */}
        {statusRelease === 'indisponivel' && (
          <div className={`mx-6 mt-4 p-3 rounded-xl border text-xs space-y-2 print:hidden ${
            avisoCliqueIndisponivel
              ? 'bg-amber-500/20 border-amber-400/60 text-amber-100'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
          }`}>
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-bold text-amber-300">
                  Release <code className="font-mono">{tagRelease}</code> ainda não publicada no GitHub Releases (404).
                </p>
                <p className="text-[11px] text-amber-100/90">
                  Publique o binário <code className="font-mono">frotas360.apk</code> nessa release para habilitar o download remoto, ou instale diretamente pelo APK compilado localmente:
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 pl-6">
              <code className="flex-1 bg-slate-950/80 border border-amber-500/30 rounded-lg px-2.5 py-1 text-[11px] font-mono text-amber-200 select-all truncate">
                {CAMINHO_APK_LOCAL}
              </code>
              <button
                type="button"
                onClick={handleCopiarCaminhoLocal}
                className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition shrink-0"
                title="Copiar caminho local do APK compilado"
              >
                {caminhoLocalCopiado ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{caminhoLocalCopiado ? 'Copiado!' : 'Copiar caminho'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Conteúdo Imprimível do Crachá */}
        <div className="p-6 overflow-y-auto space-y-5 print:p-0">
          <div 
            id="cracha-motorista-print" 
            className="bg-white text-slate-900 rounded-2xl p-6 border-2 border-slate-300 shadow-xl print:border-none print:shadow-none print:m-0 print:p-8"
          >
            {/* Topo do Crachá */}
            <div className="flex items-center justify-between pb-4 border-b-2 border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center font-bold text-lg shadow-md">
                  F360
                </div>
                <div>
                  <h4 className="text-sm font-black tracking-tight uppercase text-slate-900">
                    {activeTenant?.nome_fantasia || activeTenant?.razao_social || activeTenant?.nome || 'FROTAS 360 CCO'}
                  </h4>
                  <p className="text-[11px] font-semibold text-slate-500">
                    CRACHÁ DE OPERAÇÃO & CONDUÇÃO
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full text-[11px] font-bold">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>AUTORIZADO</span>
              </div>
            </div>

            {/* QR Codes claramente rotulados: Download do APK vs. Crachá / Token de Acesso */}
            <div className="my-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* 1. QR Code de Download do APK */}
              <div className="flex flex-col items-center justify-between p-3 bg-teal-50/60 border border-teal-200 rounded-2xl">
                <span className="mb-2 px-2.5 py-0.5 rounded-full bg-teal-700 text-white text-[10px] font-bold uppercase tracking-wider">
                  1. QR Code • Download APK
                </span>
                <div className="p-2 bg-white border-2 border-teal-800 rounded-xl shadow-inner">
                  {qrCodeDataUrl ? (
                    <img 
                      src={qrCodeDataUrl} 
                      alt={`QR Code de Download do APK para ${motorista.nome}`}
                      className="w-36 h-36 object-contain"
                    />
                  ) : (
                    <div className="w-36 h-36 flex items-center justify-center bg-slate-100 rounded-lg text-[11px] text-slate-400">
                      Gerando...
                    </div>
                  )}
                </div>
                <p className="mt-2 text-[11px] text-center text-slate-600 font-medium leading-tight">
                  Instalação do <strong className="text-teal-800">APK Android Nativo</strong> (OBD2 Bluetooth)
                </p>
              </div>

              {/* 2. QR Code / Token do Crachá de Acesso */}
              <div className="flex flex-col items-center justify-between p-3 bg-slate-50 border border-slate-300 rounded-2xl">
                <span className="mb-2 px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wider">
                  2. QR Code • Crachá / Acesso
                </span>
                <div className="p-2 bg-white border-2 border-slate-900 rounded-xl shadow-inner">
                  {qrCodeCrachaDataUrl ? (
                    <img 
                      src={qrCodeCrachaDataUrl} 
                      alt={`QR Code do Crachá de Acesso para ${motorista.nome}`}
                      className="w-36 h-36 object-contain"
                    />
                  ) : (
                    <div className="w-36 h-36 flex items-center justify-center bg-slate-100 rounded-lg text-[11px] text-slate-400">
                      Gerando...
                    </div>
                  )}
                </div>
                <p className="mt-2 text-[11px] text-center text-slate-600 font-medium leading-tight">
                  Escaneie no app ou use o <strong className="text-slate-900">Token do Crachá</strong> para entrar
                </p>
              </div>
            </div>

            {/* Dados do Condutor */}
            <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-medium flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-slate-600" /> Condutor:
                </span>
                <span className="font-bold text-slate-900 text-sm">{motorista.nome}</span>
              </div>
              
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-medium flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-slate-600" /> CNH / Categoria:
                </span>
                <span className="font-semibold text-slate-800">
                  {motorista.cnh_numero || 'Não informada'} (Cat. {motorista.cnh_categoria || 'B'})
                </span>
              </div>

              {depto && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium flex items-center gap-1.5">
                    <Building className="w-3.5 h-3.5 text-slate-600" /> Secretaria / Unidade:
                  </span>
                  <span className="font-semibold text-slate-800">{depto.nome}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-1 border-t border-slate-200/80 gap-2">
                <span className="text-slate-600 font-semibold">Token do Crachá (Acesso):</span>
                <div className="flex items-center gap-1.5">
                  <code className="bg-slate-200/90 px-2 py-0.5 rounded text-[11px] font-mono font-bold text-slate-800 select-all">
                    {token}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopiarToken}
                    className="print:hidden px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-white rounded text-[10px] font-semibold inline-flex items-center gap-1 transition"
                    title="Copiar Token do Crachá"
                  >
                    {tokenCopiado ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{tokenCopiado ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 text-[10px] text-slate-500">
                <span className="font-medium text-slate-500">Versão Disponível:</span>
                <span className="font-semibold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200/80">
                  {getFullVersionString()}
                </span>
              </div>
            </div>
          </div>

          {/* Link direto e instruções (print:hidden) */}
          <div className="bg-slate-800/80 rounded-xl p-3.5 border border-slate-700/60 space-y-2 print:hidden">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-400">
                Link Direto de Download do APK:
              </span>
              {statusRelease === 'indisponivel' ? (
                <span className="text-[10px] text-amber-300 font-semibold bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30">
                  Release pendente no GitHub
                </span>
              ) : usandoFallbackAlternativo ? (
                <span className="text-[10px] text-emerald-300 font-semibold bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/30">
                  Link alternativo ativo
                </span>
              ) : (
                <span className="text-[10px] text-teal-400 font-semibold bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/20">
                  Android 8.0+ • SPP Clássico
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={urlAtual}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-300 font-mono select-all focus:outline-none"
              />
              <button
                onClick={handleCopiarLink}
                className="p-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg transition shrink-0 flex items-center gap-1.5 text-xs font-semibold"
                title="Copiar Link"
              >
                {copiado ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                <span>{copiado ? 'Copiado!' : 'Copiar'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Rodapé com Ações (print:hidden) */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-800 bg-slate-950/60 print:hidden">
          <div className="flex items-center gap-2">
            <a
              href={urlAtual}
              onClick={handleCliqueDownloadApk}
              target="_blank"
              rel="noopener noreferrer"
              download="frotas360.apk"
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs border font-bold transition shadow-sm ${
                statusRelease === 'indisponivel'
                  ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/30'
                  : 'bg-teal-500/15 hover:bg-teal-500/25 text-teal-300 border-teal-500/30'
              }`}
              title={
                statusRelease === 'indisponivel'
                  ? `Release ${tagRelease} ainda não publicada no GitHub Releases`
                  : 'Baixar APK Android para scanner Bluetooth Clássico'
              }
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar APK Android (Bluetooth Serial)</span>
            </a>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white bg-slate-800/60 hover:bg-slate-800 border border-slate-700 rounded-xl transition"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={handleImprimir}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 rounded-xl shadow-lg shadow-emerald-900/30 transition transform active:scale-95"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Crachá / QR Code</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
