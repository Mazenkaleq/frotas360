import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { 
  X, 
  Printer, 
  Copy, 
  Check, 
  ExternalLink, 
  Smartphone, 
  ShieldCheck, 
  User, 
  CreditCard,
  Building,
  Download,
  QrCode as QrCodeIcon,
  Cpu
} from 'lucide-react';
import { Motorista } from '../types';
import { useStore } from '../store/useStore';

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
  const [copiado, setCopiado] = useState(false);
  const [modoQr, setModoQr] = useState<'pwa' | 'apk'>('pwa');

  const activeTenant = tenantAtivo || tenantAtual;
  const token = motorista?.token_acesso || (motorista as any)?.token || (motorista?.id ? `tok-${motorista.id}` : '');
  
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://frotas360.vercel.app';
  const urlAcessoPwa = `${origin}/condutor?token=${token}`;
  const urlDownloadApk = `${origin}/download/frotas360.apk`;
  const urlAtual = modoQr === 'apk' ? urlDownloadApk : urlAcessoPwa;

  const depto = departamentos.find(d => String(d.id) === String(motorista?.departamento_id));

  useEffect(() => {
    if (isOpen && motorista) {
      QRCode.toDataURL(urlAtual, {
        width: 320,
        margin: 2,
        color: {
          dark: modoQr === 'apk' ? '#042f2e' : '#090d16',
          light: '#ffffff'
        }
      })
      .then(url => setQrCodeDataUrl(url))
      .catch(err => console.error('Erro ao gerar QR Code do motorista:', err));
    }
  }, [isOpen, motorista, token, urlAtual, modoQr]);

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
            <div className="p-2 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded-xl">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">QR Code de Acesso Rápido</h3>
              <p className="text-xs text-slate-400">PWA do Condutor • Sem necessidade de senha</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Alternador de Modo QR Code (print:hidden) */}
        <div className="px-6 pt-3 pb-1 bg-slate-950/40 border-b border-slate-800/80 flex items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-1.5 p-1 bg-slate-900 rounded-xl border border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setModoQr('pwa')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                modoQr === 'pwa'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <QrCodeIcon className="w-3.5 h-3.5" />
              <span>Acesso PWA (Web)</span>
            </button>
            <button
              type="button"
              onClick={() => setModoQr('apk')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                modoQr === 'apk'
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>Instalação APK Nativo</span>
            </button>
          </div>

          <a
            href={urlDownloadApk}
            download="frotas360.apk"
            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 rounded-xl text-xs font-bold transition shrink-0"
            title="Download direto do arquivo frotas360.apk"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Baixar APK (SPP)</span>
          </a>
        </div>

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

            {/* QR Code Central */}
            <div className="my-5 flex flex-col items-center justify-center">
              <div className="p-3 bg-white border-2 border-slate-900 rounded-2xl shadow-inner">
                {qrCodeDataUrl ? (
                  <img 
                    src={qrCodeDataUrl} 
                    alt={`QR Code para ${motorista.nome}`}
                    className="w-56 h-56 object-contain"
                  />
                ) : (
                  <div className="w-56 h-56 flex items-center justify-center bg-slate-100 rounded-lg text-xs text-slate-400">
                    Gerando QR Code...
                  </div>
                )}
              </div>
              <p className="mt-2.5 text-xs text-center text-slate-500 font-medium">
                {modoQr === 'apk' ? (
                  <span>Aponte a câmera para <strong className="text-teal-700">Baixar o APK Android Nativo</strong> (OBD2 Bluetooth Serial)</span>
                ) : (
                  <span>Aponte a câmera para abrir o <strong className="text-slate-800">PWA do Condutor</strong></span>
                )}
              </p>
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

              <div className="flex items-center justify-between pt-1 border-t border-slate-200/80">
                <span className="text-slate-500 font-medium">Token ID:</span>
                <code className="bg-slate-200/80 px-2 py-0.5 rounded text-[11px] font-mono text-slate-700">
                  {token}
                </code>
              </div>
            </div>
          </div>

          {/* Link direto e instruções (print:hidden) */}
          <div className="bg-slate-800/80 rounded-xl p-3.5 border border-slate-700/60 space-y-2 print:hidden">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-400">
                {modoQr === 'apk' ? 'Link Direto de Download do APK:' : 'Link Direto de Acesso Rápido:'}
              </span>
              {modoQr === 'apk' && (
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
              href={urlDownloadApk}
              download="frotas360.apk"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs bg-teal-500/15 hover:bg-teal-500/25 text-teal-300 border border-teal-500/30 font-bold transition shadow-sm"
              title="Baixar APK Android para scanner Bluetooth Clássico"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar APK Android (Bluetooth Serial)</span>
            </a>

            <a
              href={urlAcessoPwa}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden md:inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white px-2 py-2"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>PWA Web</span>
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
