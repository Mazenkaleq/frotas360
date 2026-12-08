import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { 
  X, 
  Printer, 
  Copy, 
  Check, 
  Car, 
  ShieldCheck, 
  Cpu, 
  Building, 
  Radio, 
  Fuel,
  Maximize2,
  ExternalLink,
  RefreshCw
} from 'lucide-react';
import { Veiculo } from '../types';
import { useStore } from '../store/useStore';
import { APP_APK_FILENAME, APP_DEFAULT_APK_URL } from '../version';
import {
  StatusDisponibilidadeApk,
  lerUrlLanConfigurada,
  obterRotuloOrigemApk,
  obterUrlDiretaApkParaQrCode,
  resolverDistribuicaoApk
} from '../services/apkReleaseService';

interface QRCodeViaturaModalProps {
  isOpen: boolean;
  onClose: () => void;
  veiculo: Veiculo | null;
}

export const QRCodeViaturaModal: React.FC<QRCodeViaturaModalProps> = ({
  isOpen,
  onClose,
  veiculo
}) => {
  const { tenantAtivo, tenantAtual, departamentos } = useStore();
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>('');
  const [copiado, setCopiado] = useState(false);
  const [apkUrlAtiva, setApkUrlAtiva] = useState<string>(APP_DEFAULT_APK_URL);
  const [apkFileName, setApkFileName] = useState<string>(APP_APK_FILENAME);
  const [apkOrigemLabel, setApkOrigemLabel] = useState<string>('Bluetooth Serial');
  const [apkStatus, setApkStatus] = useState<StatusDisponibilidadeApk>('verificando');
  const [verificandoApk, setVerificandoApk] = useState(false);

  const originAtual =
    typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
      ? window.location.origin
      : 'https://frotas360.vercel.app';

  const atualizarApkUrl = () => {
    setVerificandoApk(true);
    setApkStatus('verificando');
    const urlLanInicial = lerUrlLanConfigurada(originAtual);
    if (urlLanInicial) {
      setApkUrlAtiva(obterUrlDiretaApkParaQrCode(urlLanInicial, originAtual));
    }
    resolverDistribuicaoApk(originAtual)
      .then(res => {
        const urlSegura = obterUrlDiretaApkParaQrCode(res.urlAtiva, originAtual);
        setApkUrlAtiva(urlSegura);
        setApkFileName(res.manifest.apkFileName || APP_APK_FILENAME);
        setApkOrigemLabel(obterRotuloOrigemApk(urlSegura, res.origemAtiva));
        setApkStatus(res.resultadoAtivo.status);
      })
      .catch(() => {
        setApkUrlAtiva(obterUrlDiretaApkParaQrCode(urlLanInicial || APP_DEFAULT_APK_URL, originAtual));
        setApkStatus('indisponivel');
      })
      .finally(() => setVerificandoApk(false));
  };

  useEffect(() => {
    if (!isOpen) return;
    atualizarApkUrl();
  }, [isOpen]);

  const activeTenant = tenantAtivo || tenantAtual;
  const depto = departamentos.find(d => String(d.id) === String(veiculo?.departamento_id));

  // URL absoluta do sistema para abertura direta no smartphone
  const qrCodeUrl = veiculo && typeof window !== 'undefined'
    ? `${window.location.origin}/condutor?veiculo_id=${veiculo.id}`
    : (veiculo ? `https://frotas360.com/condutor?veiculo_id=${veiculo.id}` : '');

  useEffect(() => {
    if (isOpen && veiculo && qrCodeUrl) {
      QRCode.toDataURL(qrCodeUrl, {
        width: 340,
        margin: 2,
        color: {
          dark: '#0a0e17',
          light: '#ffffff'
        }
      })
      .then(url => setQrCodeDataUrl(url))
      .catch(err => console.error('Erro ao gerar QR Code da viatura:', err));
    }
  }, [isOpen, veiculo, qrCodeUrl]);

  if (!isOpen || !veiculo) return null;

  const handleCopiarUrl = async () => {
    try {
      await navigator.clipboard.writeText(qrCodeUrl);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch (e) {
      console.warn('Falha ao copiar URL:', e);
    }
  };

  const handleImprimir = () => {
    window.print();
  };

  const isObd = veiculo.tipo_fonte_rastreamento === 'obd_bluetooth' || veiculo.fonte_dado === 'obd_bluetooth';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div 
        className="relative w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header (Não impresso) */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60 print:hidden">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 rounded-xl">
              <Car className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">Adesivo QR Code da Viatura</h3>
              <p className="text-xs text-slate-400">Para colar no painel ou para-brisa da viatura</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Conteúdo Imprimível do Adesivo da Viatura */}
        <div className="p-6 overflow-y-auto space-y-5 print:p-0">
          <div 
            id="adesivo-viatura-print"
            className="bg-white text-slate-900 rounded-2xl p-6 border-2 border-slate-300 shadow-xl print:border-none print:shadow-none print:m-0 print:p-8"
          >
            {/* Topo do Adesivo */}
            <div className="flex items-center justify-between pb-3.5 border-b-2 border-slate-200">
              <div>
                <h4 className="text-sm font-black tracking-tight uppercase text-slate-900">
                  {activeTenant?.nome_fantasia || activeTenant?.razao_social || activeTenant?.nome || 'FROTAS 360 CCO'}
                </h4>
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  SISTEMA DE GESTÃO DE FROTA & TELEMETRIA MUNICIPAL
                </p>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1 bg-blue-100 text-blue-900 rounded-full text-[10px] font-extrabold uppercase">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>VIATURA OFICIAL</span>
              </div>
            </div>

            {/* Placa Estilo Mercosul */}
            <div className="my-4 max-w-[260px] mx-auto border-2 border-slate-900 rounded-lg overflow-hidden shadow-md">
              <div className="bg-[#003399] px-3 py-1 flex items-center justify-between text-white text-[11px] font-bold">
                <span className="tracking-widest">BRASIL</span>
                <span className="text-[9px] opacity-80">MERCOSUL</span>
              </div>
              <div className="bg-white text-slate-900 py-1.5 text-center font-mono font-black text-2xl tracking-widest">
                {veiculo.placa}
              </div>
            </div>

            {/* QR Code Central */}
            <div className="my-3 flex flex-col items-center justify-center">
              <div className="p-3 bg-white border-2 border-slate-900 rounded-2xl shadow-inner">
                {qrCodeDataUrl ? (
                  <img 
                    src={qrCodeDataUrl} 
                    alt={`QR Code da viatura ${veiculo.placa}`}
                    className="w-56 h-56 object-contain"
                  />
                ) : (
                  <div className="w-56 h-56 flex items-center justify-center bg-slate-100 rounded-lg text-xs text-slate-400">
                    Gerando QR Code...
                  </div>
                )}
              </div>
              <p className="mt-2 text-xs text-center font-bold text-slate-800">
                ESCANEAR AO ASSUMIR ESTA VIATURA
              </p>
              <p className="text-[11px] text-center text-slate-500">
                PWA do Condutor Frotas 360 • Abertura e Pareamento Instantâneo
              </p>
              <p className="text-[9px] text-center font-mono text-slate-400 mt-1 select-all break-all">
                {qrCodeUrl}
              </p>
            </div>

            {/* Dados do Veículo */}
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-medium">Modelo / Marca:</span>
                <span className="font-bold text-slate-900">{veiculo.marca} {veiculo.modelo} ({veiculo.ano})</span>
              </div>
              
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-medium flex items-center gap-1">
                  <Cpu className="w-3.5 h-3.5 text-slate-500" /> Modalidade Telemetria:
                </span>
                <span className={`font-semibold px-2 py-0.5 rounded text-[11px] ${
                  isObd 
                    ? 'bg-purple-100 text-purple-800 font-bold' 
                    : 'bg-emerald-100 text-emerald-800 font-bold'
                }`}>
                  {isObd ? 'OBD2 Bluetooth (ELM327)' : 'Celular Puro (GPS)'}
                </span>
              </div>

              {depto && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium flex items-center gap-1">
                    <Building className="w-3.5 h-3.5 text-slate-500" /> Lotação / Órgão:
                  </span>
                  <span className="font-semibold text-slate-800">{depto.nome}</span>
                </div>
              )}

              {veiculo.numero_patrimonio && (
                <div className="flex items-center justify-between pt-1 border-t border-slate-200">
                  <span className="text-slate-500 font-medium">Patrimônio / Frota:</span>
                  <span className="font-mono font-bold text-slate-800">#{veiculo.numero_patrimonio}</span>
                </div>
              )}
            </div>

            {/* Rodapé Informativo do Adesivo */}
            <div className="mt-3 text-center text-[10px] text-slate-400">
              Fixar este adesivo em local visível no painel frontal ou canto do para-brisa.
            </div>
          </div>

          {/* URL Codificada (print:hidden) */}
          <div className="bg-slate-800/80 rounded-xl p-3.5 border border-slate-700/60 space-y-2 print:hidden">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-400">Link Completo no QR Code (Abertura Nativa no Celular):</span>
              <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                ✓ Compatível com a Câmera
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={qrCodeUrl}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-cyan-300 font-mono select-all focus:outline-none"
              />
              <button
                onClick={handleCopiarUrl}
                className="p-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg transition shrink-0 flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
                title="Copiar Link"
              >
                {copiado ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                <span>{copiado ? 'Copiado!' : 'Copiar'}</span>
              </button>
              <a
                href={qrCodeUrl}
                target="_blank"
                rel="noreferrer"
                className="p-2 bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 hover:text-white rounded-lg transition shrink-0 flex items-center gap-1 text-xs font-semibold border border-cyan-500/30"
                title="Testar abertura do link em nova aba"
              >
                <ExternalLink className="w-4 h-4" />
                <span className="hidden sm:inline">Testar</span>
              </a>
            </div>
          </div>
        </div>

        {/* Rodapé com Ações (print:hidden) */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-800 bg-slate-950/60 print:hidden gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <a
              href={apkUrlAtiva}
              target="_blank"
              rel="noopener noreferrer"
              download={apkFileName}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs bg-teal-500/15 hover:bg-teal-500/25 text-teal-300 border border-teal-500/30 font-bold transition shadow-sm"
              title={`Baixar ${apkFileName} (${apkOrigemLabel})`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  apkStatus === 'disponivel'
                    ? 'bg-emerald-400'
                    : apkStatus === 'rede_local'
                    ? 'bg-cyan-400'
                    : apkStatus === 'indisponivel'
                    ? 'bg-amber-400'
                    : 'bg-slate-400'
                }`}
              />
              <span>Baixar {apkFileName} ({apkOrigemLabel})</span>
            </a>
            <button
              type="button"
              onClick={atualizarApkUrl}
              disabled={verificandoApk}
              className="p-2 rounded-xl text-xs bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700 transition disabled:opacity-50"
              title="Reverificar disponibilidade do APK"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-teal-400 ${verificandoApk ? 'animate-spin' : ''}`} />
            </button>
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
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 rounded-xl shadow-lg shadow-cyan-900/30 transition transform active:scale-95"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Adesivo da Viatura</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
