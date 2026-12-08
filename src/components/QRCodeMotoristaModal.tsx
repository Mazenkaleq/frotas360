import React, { useState, useEffect, useCallback } from 'react';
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
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  ExternalLink,
  ArrowLeftRight,
  Wifi
} from 'lucide-react';
import { Motorista } from '../types';
import { useStore } from '../store/useStore';
import {
  APP_APK_FILENAME,
  APP_BUILD_ID,
  APP_DEFAULT_APK_URL,
  APP_NAME,
  APP_VERSION,
  getFullVersionString
} from '../version';
import {
  OrigemApk,
  ResolucaoDistribuicaoApk,
  StatusDisponibilidadeApk,
  lerUrlLanConfigurada,
  normalizarUrlPublicaApk,
  obterRotuloOrigemApk,
  obterUrlDiretaApkParaQrCode,
  resolverDistribuicaoApk,
  salvarUrlLanConfigurada
} from '../services/apkReleaseService';

interface QRCodeMotoristaModalProps {
  isOpen: boolean;
  onClose: () => void;
  motorista: Motorista | null;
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
  const [downloadIniciado, setDownloadIniciado] = useState(false);

  const [verificando, setVerificando] = useState<boolean>(false);
  const [resolucao, setResolucao] = useState<ResolucaoDistribuicaoApk | null>(null);
  const [origemSelecionada, setOrigemSelecionada] = useState<OrigemApk>('principal');

  const [mostrarConfigLan, setMostrarConfigLan] = useState<boolean>(false);
  const [inputUrlLan, setInputUrlLan] = useState<string>('');
  const [erroUrlLan, setErroUrlLan] = useState<string>('');

  const activeTenant = tenantAtivo || tenantAtual;
  const token =
    motorista?.token_acesso ||
    (motorista as any)?.token ||
    (motorista?.id ? `tok-${motorista.id}` : '');

  const origin =
    typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
      ? window.location.origin
      : 'https://frotas360.vercel.app';
  const urlCrachaAcesso = token ? `${origin}/condutor?token=${encodeURIComponent(token)}` : '';
  const depto = departamentos.find(d => String(d.id) === String(motorista?.departamento_id));

  const executarVerificacao = useCallback(
    async (urlLanOverride?: string) => {
      setVerificando(true);
      try {
        const res = await resolverDistribuicaoApk(origin, urlLanOverride);
        setResolucao(res);
        setOrigemSelecionada(res.origemAtiva);
      } finally {
        setVerificando(false);
      }
    },
    [origin]
  );

  useEffect(() => {
    if (!isOpen) return;
    const lanSalva = lerUrlLanConfigurada(origin);
    setInputUrlLan(lanSalva);
    setErroUrlLan('');
    setMostrarConfigLan(false);
    executarVerificacao();
  }, [isOpen, origin, executarVerificacao]);

  const manifestAtivo = resolucao?.manifest;
  const appNomeExibir = manifestAtivo?.appName || APP_NAME;
  const versaoExibir = manifestAtivo?.version || APP_VERSION;
  const buildExibir = manifestAtivo?.build || APP_BUILD_ID;
  const arquivoApkExibir = manifestAtivo?.apkFileName || APP_APK_FILENAME;

  const temFallbackConfigurado = Boolean(resolucao?.urlFallback);
  const urlLanAtiva = resolucao?.urlLan || lerUrlLanConfigurada(origin);
  const temLanConfigurada = Boolean(urlLanAtiva);
  const usandoLan = (origemSelecionada === 'lan' || (!resolucao && temLanConfigurada)) && temLanConfigurada;
  const usandoFallback = origemSelecionada === 'fallback' && temFallbackConfigurado;

  const urlSelecionadaBruta = usandoLan
    ? urlLanAtiva
    : usandoFallback
    ? resolucao?.urlFallback || APP_DEFAULT_APK_URL
    : resolucao?.urlPrincipal || APP_DEFAULT_APK_URL;

  // Garante estritamente a URL direta completa do arquivo frotas360.apk (asset da release ou LAN configurada; nunca raiz do repositório)
  const urlAtual = obterUrlDiretaApkParaQrCode(urlSelecionadaBruta, origin);

  const resultadoSelecionado = usandoLan
    ? resolucao?.resultadoLan || resolucao?.resultadoAtivo || null
    : usandoFallback
    ? resolucao?.resultadoFallback || resolucao?.resultadoAtivo || null
    : resolucao?.resultadoPrincipal || resolucao?.resultadoAtivo || null;

  const statusRelease: StatusDisponibilidadeApk = verificando
    ? 'verificando'
    : resultadoSelecionado?.status || 'verificando';

  const origemLabel = obterRotuloOrigemApk(
    urlAtual,
    usandoLan ? 'lan' : usandoFallback ? 'fallback' : 'principal'
  );

  useEffect(() => {
    if (!isOpen || !motorista) return;
    let ativo = true;

    const urlQrApk = obterUrlDiretaApkParaQrCode(urlAtual, origin);
    QRCode.toDataURL(urlQrApk, {
      width: 320,
      margin: 3,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#ffffff'
      }
    })
      .then(url => {
        if (ativo) setQrCodeDataUrl(url);
      })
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
        .then(url => {
          if (ativo) setQrCodeCrachaDataUrl(url);
        })
        .catch(err => console.error('Erro ao gerar QR Code do crachá:', err));
    } else {
      setQrCodeCrachaDataUrl('');
    }

    return () => {
      ativo = false;
    };
  }, [isOpen, motorista, token, urlAtual, urlCrachaAcesso, origin]);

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

  const origensDisponiveis: OrigemApk[] = [
    ...(temLanConfigurada ? (['lan'] as OrigemApk[]) : []),
    'principal',
    ...(temFallbackConfigurado ? (['fallback'] as OrigemApk[]) : [])
  ];

  const handleAlternarOrigem = () => {
    if (origensDisponiveis.length < 2) return;
    setOrigemSelecionada(prev => {
      const idx = origensDisponiveis.indexOf(prev);
      return origensDisponiveis[(idx + 1) % origensDisponiveis.length] || 'principal';
    });
  };

  const handleAplicarUrlLan = async () => {
    const raw = inputUrlLan.trim();
    if (!raw) {
      salvarUrlLanConfigurada('', origin);
      setErroUrlLan('');
      setMostrarConfigLan(false);
      await executarVerificacao('');
      return;
    }
    const validada = normalizarUrlPublicaApk(raw, origin);
    if (!validada) {
      setErroUrlLan('Informe uma URL HTTP/HTTPS válida (ex.: http://192.168.1.10:8080/frotas360.apk).');
      return;
    }
    setErroUrlLan('');
    salvarUrlLanConfigurada(validada, origin);
    setInputUrlLan(validada);
    setMostrarConfigLan(false);
    await executarVerificacao(validada);
  };

  const handleLimparUrlLan = async () => {
    setInputUrlLan('');
    setErroUrlLan('');
    setMostrarConfigLan(false);
    salvarUrlLanConfigurada('', origin);
    await executarVerificacao('');
  };

  const handleCliqueDownloadApk = () => {
    setDownloadIniciado(true);
    setTimeout(() => setDownloadIniciado(false), 3000);
  };

  const handleImprimir = () => {
    window.print();
  };

  const renderSeloStatus = () => {
    const tooltipMotivo = resultadoSelecionado?.motivo || `Origem: ${origemLabel}`;

    if (statusRelease === 'verificando') {
      return (
        <span
          title="Verificando disponibilidade do APK"
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800 text-slate-300 border border-slate-700"
        >
          <RefreshCw className="w-3 h-3 animate-spin text-teal-400" />
          <span>Verificando...</span>
        </span>
      );
    }
    if (statusRelease === 'disponivel') {
      return (
        <span
          title={tooltipMotivo}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
        >
          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
          <span>Disponível • {origemLabel}</span>
        </span>
      );
    }
    if (statusRelease === 'rede_local') {
      return (
        <span
          title={tooltipMotivo}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/35"
        >
          <Wifi className="w-3 h-3 text-cyan-400" />
          <span>Wi-Fi Local (LAN)</span>
        </span>
      );
    }
    if (statusRelease === 'bloqueado_cors') {
      return (
        <span
          title={tooltipMotivo}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30"
        >
          <ExternalLink className="w-3 h-3 text-sky-400" />
          <span>{origemLabel}</span>
        </span>
      );
    }

    const rotuloIndisp =
      resultadoSelecionado?.codigoErro === 'REPO_PRIVADO'
        ? 'Repo privado no GitHub'
        : resultadoSelecionado?.codigoErro === 'NO_SUCH_BUCKET'
        ? 'Indisponível no host'
        : 'Release pendente';

    return (
      <span
        title={tooltipMotivo}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/35"
      >
        <AlertTriangle className="w-3 h-3 text-amber-400" />
        <span>{rotuloIndisp}</span>
      </span>
    );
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
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-semibold text-white">
                  {appNomeExibir} • Instalação do App Nativo
                </h3>
                <span className="px-2 py-0.5 rounded-md bg-teal-500/15 text-teal-300 border border-teal-500/30 font-mono text-[10px] font-bold">
                  v{versaoExibir} • {buildExibir}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {arquivoApkExibir} • Android 8.0+ (Bluetooth OBD2 SPP)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Faixa compacta: selo discreto de status + Reverificar + Baixar APK (print:hidden) */}
        <div className="px-6 py-2.5 bg-slate-950/40 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex items-center gap-2 flex-wrap">
            <Cpu className="w-3.5 h-3.5 text-teal-400 shrink-0" />
            {renderSeloStatus()}
            {origensDisponiveis.length > 1 && (
              <button
                type="button"
                onClick={handleAlternarOrigem}
                disabled={verificando}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition disabled:opacity-50"
                title="Alternar origem do link do APK"
              >
                <ArrowLeftRight className="w-3 h-3 text-teal-400" />
                <span>Alternar origem</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => executarVerificacao()}
              disabled={verificando}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-[11px] font-semibold transition disabled:opacity-60"
              title="Reverificar disponibilidade do APK"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-teal-400 ${verificando ? 'animate-spin' : ''}`} />
              <span>Reverificar</span>
            </button>

            <a
              href={urlAtual}
              onClick={handleCliqueDownloadApk}
              target="_blank"
              rel="noopener noreferrer"
              download={arquivoApkExibir}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition shrink-0 border ${
                downloadIniciado
                  ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                  : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
              }`}
              title={`Baixar ${arquivoApkExibir} (${origemLabel})`}
            >
              {downloadIniciado ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">
                {downloadIniciado ? 'Iniciado!' : 'Baixar APK'}
              </span>
            </a>
          </div>
        </div>

        {/* Conteúdo Principal: Crachá e os dois QR Codes em destaque */}
        <div className="p-6 overflow-y-auto space-y-4 print:p-0">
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
                    {activeTenant?.nome_fantasia ||
                      activeTenant?.razao_social ||
                      activeTenant?.nome ||
                      'FROTAS 360 CCO'}
                  </h4>
                  <p className="text-[11px] font-semibold text-slate-500">
                    CRACHÁ DE OPERAÇÃO &amp; CONDUÇÃO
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
                      alt={`QR Code de Download do APK ${arquivoApkExibir} para ${motorista.nome}`}
                      className="w-36 h-36 object-contain"
                    />
                  ) : (
                    <div className="w-36 h-36 flex items-center justify-center bg-slate-100 rounded-lg text-[11px] text-slate-400">
                      Gerando...
                    </div>
                  )}
                </div>
                <p className="mt-2 text-[11px] text-center text-slate-600 font-medium leading-tight">
                  Instalação do <strong className="text-teal-800">{appNomeExibir}</strong> ({arquivoApkExibir})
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
                    {tokenCopiado ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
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

          {/* Link direto compacto + opção recolhível para Wi-Fi local (LAN) (print:hidden) */}
          <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-700/60 space-y-2 print:hidden">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-400">
                Link Direto do APK ({origemLabel}):
              </span>
              <button
                type="button"
                onClick={() => setMostrarConfigLan(prev => !prev)}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-300 hover:text-cyan-200 transition"
              >
                <Wifi className="w-3 h-3" />
                <span>{mostrarConfigLan ? 'Ocultar Wi-Fi LAN' : temLanConfigurada ? 'Editar Wi-Fi LAN' : 'Usar Wi-Fi LAN'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div
                title={urlAtual}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-[11px] text-slate-300 font-mono select-all break-all leading-snug"
              >
                {urlAtual}
              </div>
              <button
                type="button"
                onClick={handleCopiarLink}
                className="p-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg transition shrink-0 flex items-center gap-1.5 text-xs font-semibold"
                title="Copiar Link Direto do APK"
              >
                {copiado ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                <span>{copiado ? 'Copiado!' : 'Copiar'}</span>
              </button>
              <a
                href={urlAtual}
                onClick={handleCliqueDownloadApk}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 bg-slate-700 hover:bg-slate-600 text-teal-300 rounded-lg transition shrink-0 flex items-center gap-1 text-xs font-semibold"
                title="Abrir link direto em nova aba"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>

            {mostrarConfigLan && (
              <div className="pt-2 border-t border-slate-700/60 space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={inputUrlLan}
                    onChange={e => {
                      setInputUrlLan(e.target.value);
                      if (erroUrlLan) setErroUrlLan('');
                    }}
                    placeholder={`http://192.168.1.10:8080/${arquivoApkExibir}`}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-200 placeholder-slate-500 font-mono focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAplicarUrlLan}
                    disabled={verificando}
                    className="px-3 py-1.5 bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/40 rounded-lg text-[11px] font-semibold transition shrink-0 disabled:opacity-50"
                  >
                    Aplicar
                  </button>
                  {temLanConfigurada && (
                    <button
                      type="button"
                      onClick={handleLimparUrlLan}
                      className="px-2 py-1.5 text-[11px] text-slate-400 hover:text-rose-300 transition shrink-0"
                      title="Remover URL local e voltar para version.json"
                    >
                      Limpar
                    </button>
                  )}
                </div>
                {erroUrlLan && <p className="text-[10px] text-rose-300">{erroUrlLan}</p>}
              </div>
            )}
          </div>
        </div>

        {/* Rodapé com Ações (print:hidden) */}
        <div className="flex items-center justify-between gap-2 flex-wrap px-6 py-4 border-t border-slate-800 bg-slate-950/60 print:hidden">
          <a
            href={urlAtual}
            onClick={handleCliqueDownloadApk}
            target="_blank"
            rel="noopener noreferrer"
            download={arquivoApkExibir}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs border font-bold transition shadow-sm ${
              downloadIniciado
                ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                : 'bg-teal-500/15 hover:bg-teal-500/25 text-teal-300 border-teal-500/30'
            }`}
            title={`Baixar ${arquivoApkExibir} (${origemLabel})`}
          >
            {downloadIniciado ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
            <span>{downloadIniciado ? 'Download iniciado!' : `Baixar ${arquivoApkExibir}`}</span>
          </a>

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
