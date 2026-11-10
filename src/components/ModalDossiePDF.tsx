import React from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { DossieDadosDia, FolhaDossieDia, CSS_IMPRESSAO } from '../pages/HistoricoRotas';

export interface ModalDossiePDFProps {
  dias: DossieDadosDia[];
  onFechar: () => void;
}

export const ModalDossiePDF: React.FC<ModalDossiePDFProps> = ({ dias, onFechar }) => {
  return createPortal(
    <div
      id="dossie-portal"
      className="fixed inset-0 z-[3000] bg-slate-950/90 overflow-auto p-4 sm:p-8"
    >
      <style>{CSS_IMPRESSAO}</style>

      <div className="no-print max-w-[190mm] mx-auto mb-4 flex items-center justify-between gap-3 bg-slate-900/90 p-3 rounded-2xl border border-slate-800 shadow-xl">
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-200 font-bold">Pré-visualização do Dossiê de Auditoria</span>
          <span className="text-[11px] bg-sky-500/20 text-sky-400 border border-sky-500/30 px-2 py-0.5 rounded-full font-semibold">
            {dias.length} {dias.length === 1 ? 'dia operacional (1 folha A4)' : 'dias operacionais (1 folha por dia)'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer transition-all active:scale-95"
          >
            <Printer className="w-4 h-4" /> Imprimir / Salvar PDF
          </button>
          <button
            type="button"
            onClick={onFechar}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 cursor-pointer transition-all"
          >
            <X className="w-4 h-4" /> Fechar
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-[190mm] space-y-6 print:space-y-0">
        {dias.map(dia => (
          <FolhaDossieDia key={dia.dataYmd} dia={dia} />
        ))}
      </div>
    </div>,
    document.body
  );
};

export default ModalDossiePDF;
