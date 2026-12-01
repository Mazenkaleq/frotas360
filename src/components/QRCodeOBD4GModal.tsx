import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { Smartphone, Download, Check, Copy, Car } from 'lucide-react';
import { Motorista } from '../types';
import { useStore } from '../store/useStore';

interface QRCodeOBD4GModalProps {
  isOpen: boolean;
  onClose: () => void;
  motorista: Motorista | null;
}

export const QRCodeOBD4GModal: React.FC<QRCodeOBD4GModalProps> = ({
  isOpen,
  onClose,
  motorista
}) => {
  const { tenantAtivo, tenantAtual } = useStore();
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>('');
  const [copiado, setCopiado] = useState(false);

  const activeTenant = tenantAtivo || tenantAtual;
  const tid = motorista?.tenant_id || activeTenant?.id || '';
  const mid = motorista?.id || '';

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://frotas360.vercel.app';
  const urlAgente = `${origin}/agente-obd4g?t=${encodeURIComponent(String(tid))}&m=${encodeURIComponent(String(mid))}`;

  useEffect(() => {
    if (isOpen && motorista) {
      QRCode.toDataURL(urlAgente, {
        width: 320,
        margin: 2,
        color: {
          dark: '#0369a1',
          light: '#ffffff'
        }
      })
      .then(url => setQrCodeDataUrl(url))
      .catch(err => console.error('Erro ao gerar QR Code OBD2 4G:', err));
    }
  }, [isOpen, motorista, urlAgente]);

  if (!isOpen || !motorista) return null;

  const handleCopiarLink = async () => {
    try {
      await navigator.clipboard.writeText(urlAgente);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch (e) {
      console.warn('Falha ao copiar link:', e);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn">
      <div className="relative w-full max-w-md bg-slate-900 border border-sky-500/30 rounded-2xl p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-sky-400" />
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              Identificação OBD2 4G
            </h3>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg"
          >
            ✕
          </button>
        </div>

        <div className="text-center space-y-1">
          <p className="text-xs font-bold text-sky-300">
            {motorista.nome}
          </p>
          <p className="text-[11px] text-slate-400">
            Aponte a câmera do celular para abrir o Agente OBD2 4G (Identificação do Condutor)
          </p>
        </div>

        {qrCodeDataUrl && (
          <div className="flex justify-center p-3 bg-white rounded-xl shadow-inner max-w-[240px] mx-auto">
            <img src={qrCodeDataUrl} alt="QR Code OBD2 4G" className="w-full h-auto" />
          </div>
        )}

        <div className="space-y-2 pt-2">
          <div className="p-2.5 bg-slate-950/70 border border-slate-800 rounded-xl flex items-center justify-between gap-2">
            <input
              type="text"
              readOnly
              value={urlAgente}
              className="bg-transparent text-[11px] font-mono text-slate-300 w-full truncate focus:outline-none"
            />
            <button
              onClick={handleCopiarLink}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 text-xs font-bold rounded-lg border border-sky-500/30 shrink-0"
            >
              {copiado ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiado ? 'Copiado!' : 'Copiar'}</span>
            </button>
          </div>

          <div className="text-[10px] text-slate-400 space-y-1 bg-slate-950/40 p-3 rounded-xl border border-slate-800/80">
            <p className="flex items-center gap-1.5 text-slate-300 font-semibold">
              <Car className="w-3.5 h-3.5 text-sky-400" />
              Viaturas de Uso Compartilhado:
            </p>
            <p>
              • <strong>Android:</strong> Permite baixar o Agente OBD2 4G com os parâmetros pré-configurados.
            </p>
            <p>
              • <strong>iOS:</strong> Permite Check-in Rápido em 1 toque para assumir a viatura compartilhada.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
