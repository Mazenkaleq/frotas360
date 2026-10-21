import React, { useState } from 'react';
import { 
  AlertTriangle, 
  CheckCircle, 
  Clock, 
  MapPin, 
  Flame, 
  Zap, 
  ShieldAlert, 
  CheckCircle2, 
  Filter,
  Check,
  Truck
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { usePermission } from '../hooks/usePermission';
import { SeveridadeAlerta } from '../types';

export const Alertas: React.FC = () => {
  const { alertas, reconhecerAlerta, usuarioAtual, tenantAtual, tenantAtivoId } = useStore();
  const podeEditar = usePermission('central_alertas', 'pode_editar');

  const [filtroSeveridade, setFiltroSeveridade] = useState<string>('todos');
  const [apenasPendentes, setApenasPendentes] = useState<boolean>(true);
  const [mensagemSucesso, setMensagemSucesso] = useState<string | null>(null);

  const targetTid = tenantAtual?.id || tenantAtivoId;
  const alertasDoTenant = (alertas || []).filter(a => {
    if (!a) return false;
    if (targetTid && a.tenant_id) {
      return String(a.tenant_id) === String(targetTid);
    }
    return true;
  });

  const handleReconhecer = async (id: string | number) => {
    if (!podeEditar) return;
    const ok = await reconhecerAlerta(id);
    if (ok) {
      setMensagemSucesso(`Alerta #${id} reconhecido operacionalmente.`);
      setTimeout(() => setMensagemSucesso(null), 3500);
    }
  };

  const filtrados = alertasDoTenant.filter(a => {
    if (apenasPendentes && a.reconhecido) return false;
    if (filtroSeveridade !== 'todos' && a.severidade !== filtroSeveridade) return false;
    return true;
  });

  return (
    <div className="space-y-6 pb-12 animate-fadeIn">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-red-500/10 border border-red-500/30 rounded-xl">
            <AlertTriangle className="w-6 h-6 text-red-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              Central de Alertas Críticos & Ocorrências CCO
            </h1>
            <p className="text-sm text-slate-400">
              Detecção em tempo real de anomalias na ECU (superaquecimento, excesso de velocidade e violações)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
            <button
              onClick={() => setApenasPendentes(true)}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
                apenasPendentes ? 'bg-red-500 text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Pendentes ({alertasDoTenant.filter(a => !a.reconhecido).length})
            </button>
            <button
              onClick={() => setApenasPendentes(false)}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
                !apenasPendentes ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Todos ({alertasDoTenant.length})
            </button>
          </div>
        </div>
      </div>

      {mensagemSucesso && (
        <div className="flex items-center gap-3 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-400 text-sm animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span>{mensagemSucesso}</span>
        </div>
      )}

      {/* Lista de Alertas */}
      <div className="space-y-3">
        {filtrados.length === 0 ? (
          <div className="bg-slate-900/40 p-12 text-center rounded-2xl border border-slate-800 space-y-3">
            <CheckCircle className="w-10 h-10 text-emerald-400 mx-auto" />
            <h3 className="text-lg font-bold text-white">Nenhum alerta crítico pendente!</h3>
            <p className="text-sm text-slate-400">Todos os veículos estão operando dentro dos parâmetros de conformidade.</p>
          </div>
        ) : (
          filtrados.map(a => {
            const isCritico = a.severidade === 'critica';
            const isReconhecido = Boolean(a.reconhecido);

            return (
              <div
                key={a.id}
                className={`p-5 rounded-2xl border backdrop-blur-md transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                  !isReconhecido
                    ? isCritico
                      ? 'bg-red-950/25 border-red-500/40 shadow-xl shadow-red-950/20'
                      : 'bg-amber-950/20 border-amber-500/40'
                    : 'bg-slate-900/50 border-slate-800 opacity-70'
                }`}
              >
                <div className="flex items-start gap-4">
                  <div
                    className={`p-3 rounded-xl border mt-1 flex-shrink-0 ${
                      !isReconhecido
                        ? isCritico
                          ? 'bg-red-500/20 border-red-500/40 text-red-400'
                          : 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                        : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    {isCritico ? <Flame className="w-6 h-6 animate-pulse" /> : <AlertTriangle className="w-6 h-6" />}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-950 border border-slate-800 font-bold text-white">
                        {a.veiculo_placa}
                      </span>
                      <span className="text-xs text-slate-400">
                        {a.veiculo_modelo}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          isCritico
                            ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                            : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                        }`}
                      >
                        Severidade {a.severidade}
                      </span>
                    </div>

                    <h3 className="text-base font-bold text-white tracking-tight">
                      {a.titulo}
                    </h3>
                    <p className="text-xs text-slate-300 max-w-3xl leading-relaxed">
                      {a.descricao}
                    </p>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400 pt-1 font-mono">
                      <span>Valor Registrado: <strong className="text-red-400 font-bold">{a.valor_registrado}</strong></span>
                      <span>Limite Permitido: <strong className="text-slate-300">{a.valor_limite}</strong></span>
                      <span className="flex items-center gap-1 text-slate-500">
                        <Clock className="w-3.5 h-3.5" /> {a.data_hora}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 self-end md:self-center flex-shrink-0">
                  {isReconhecido ? (
                    <div className="text-right">
                      <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1 justify-end">
                        <Check className="w-4 h-4" /> Reconhecido
                      </span>
                      <span className="text-[10px] text-slate-500 block">
                        por {a.reconhecido_por || 'Operador'}
                      </span>
                    </div>
                  ) : podeEditar ? (
                    <button
                      onClick={() => handleReconhecer(a.id)}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-xl border border-slate-700 active:scale-95 transition-all shadow-md flex items-center gap-1.5"
                    >
                      <Check className="w-4 h-4 text-emerald-400" />
                      <span>Reconhecer Alerta</span>
                    </button>
                  ) : (
                    <span className="text-xs text-slate-500 italic">Pendente</span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
