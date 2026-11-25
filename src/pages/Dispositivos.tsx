import React, { useState, useEffect } from 'react';
import { 
  Cpu, 
  Plus, 
  Radio, 
  CheckCircle2, 
  Trash2,
  AlertTriangle,
  AlertCircle,
  X,
  Smartphone,
  Car,
  Bluetooth,
  RefreshCw,
  Building
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { usePermission } from '../hooks/usePermission';
import { supabaseApi } from '../services/supabaseApi';
import { DispositivoRastreador } from '../types';

export const Dispositivos: React.FC = () => {
  const { tenantAtual, tenantAtivoId } = useStore();
  const podeCriar = usePermission('dispositivos_obd2', 'pode_criar');
  const [dispositivos, setDispositivos] = useState<DispositivoRastreador[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [dispExcluindo, setDispExcluindo] = useState<DispositivoRastreador | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const targetTid = tenantAtual?.id || tenantAtivoId;

  const carregarDispositivos = async () => {
    try {
      setCarregando(true);
      setErro(null);
      // Se for superadmin e não houver targetTid específico ou for visualização geral, carrega de todos ou do tenant selecionado
      const lista = await supabaseApi.getDispositivos(targetTid || undefined);
      setDispositivos(lista || []);
    } catch (e: any) {
      console.error('Erro ao carregar rastreadores:', e);
      setErro('Falha ao carregar dispositivos do banco de dados.');
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => {
    carregarDispositivos();
  }, [targetTid]);

  const confirmarExclusao = async () => {
    if (!dispExcluindo) return;
    try {
      setExcluindo(true);
      await supabaseApi.excluirDispositivo(dispExcluindo.id);
      await carregarDispositivos();
      setMensagem(`Rastreador IMEI ${dispExcluindo.imei} excluído com sucesso!`);
      setDispExcluindo(null);
      setTimeout(() => setMensagem(null), 4000);
    } catch (err: any) {
      console.error('Erro ao excluir dispositivo:', err);
      setErro(`Falha ao excluir rastreador: ${err.message || 'Erro inesperado'}`);
    } finally {
      setExcluindo(false);
    }
  };

  return (
    <div className="space-y-6 pb-12 animate-fadeIn max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl">
            <Cpu className="w-6 h-6 text-amber-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Dispositivos Rastreadores 4G & OBD2
              </h1>
              {tenantAtual && (
                <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-700">
                  <Building className="w-3 h-3 text-amber-400" />
                  {tenantAtual.nome_fantasia || tenantAtual.razao_social}
                </span>
              )}
            </div>
            <p className="text-sm text-slate-400">
              Hardwares agnósticos, portas de escuta TCP/UDP, protocolos de fábrica e telemetria de chips M2M
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => carregarDispositivos()}
            disabled={carregando}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 active:scale-95 transition-all rounded-xl border border-slate-700 cursor-pointer"
            title="Atualizar lista"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin text-amber-400' : ''}`} />
            <span>Atualizar</span>
          </button>

          {podeCriar && (
            <a
              href="/veiculos"
              className="flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-brand-primary hover:bg-brand-primary-hover active:scale-95 transition-all rounded-xl shadow-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>+ Novo Rastreador (Assistente)</span>
            </a>
          )}
        </div>
      </div>

      {mensagem && (
        <div className="flex items-center gap-3 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-emerald-400 text-sm animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span>{mensagem}</span>
        </div>
      )}

      {erro && (
        <div className="flex items-center justify-between p-4 bg-rose-500/10 border border-rose-500/30 rounded-2xl text-rose-400 text-sm animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <span>{erro}</span>
          </div>
          <button onClick={() => setErro(null)} className="p-1 hover:text-white rounded">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ESTADO VAZIO AMIGÁVEL OU GRID */}
      {carregando ? (
        <div className="p-12 text-center text-slate-400 text-sm">
          <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary mb-3" />
          <p>Consultando rastreadores no Supabase...</p>
        </div>
      ) : dispositivos.length === 0 ? (
        <div className="bg-slate-900/40 p-12 rounded-3xl border border-slate-800 text-center max-w-xl mx-auto space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto text-amber-400">
            <Cpu className="w-7 h-7" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">Nenhum Rastreador Cadastrado</h3>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Nenhum rastreador 4G, hardware OBD2 ou dispositivo celular foi encontrado para o tenant ativo. Os rastreadores são vinculados e persistidos automaticamente ao cadastrar ou sincronizar uma viatura.
            </p>
          </div>
          <a
            href="/veiculos"
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Cadastrar Viatura com Rastreador</span>
          </a>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {dispositivos.map(d => (
            <div
              key={d.id}
              className="bg-slate-900/70 p-5 rounded-2xl border border-slate-800 space-y-4 hover:border-slate-700 transition-all shadow-xl flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-base font-bold text-white">
                        IMEI: {d.imei}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                        {d.status_conexao || 'Online'}
                      </span>
                      {d.tipo_fonte === 'celular' && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30 flex items-center gap-1">
                          <Smartphone className="w-3 h-3" /> Celular GPS
                        </span>
                      )}
                      {d.tipo_fonte === 'obd_bluetooth' && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 flex items-center gap-1">
                          <Bluetooth className="w-3 h-3" /> OBD2 Bluetooth
                        </span>
                      )}
                      {(d.tipo_fonte === 'obd2' || d.tipo_fonte === 'obd_4g') && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center gap-1">
                          <Radio className="w-3 h-3" /> OBD2 4G Nativo
                        </span>
                      )}
                    </div>
                    
                    {/* Viatura Vinculada (Placa e Modelo) */}
                    {d.veiculo_placa && (
                      <div className="flex items-center gap-1.5 mt-2">
                        <span className="text-[11px] font-mono font-black text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded-lg border border-amber-500/30 flex items-center gap-1">
                          <Car className="w-3.5 h-3.5 text-amber-400" />
                          {d.veiculo_placa}
                        </span>
                        {d.veiculo_modelo && (
                          <span className="text-xs text-slate-300 font-semibold truncate max-w-[200px]">
                            {d.veiculo_modelo}
                          </span>
                        )}
                      </div>
                    )}

                    <p className="text-xs text-slate-400 mt-1.5">
                      Hardware: <strong className="text-slate-200">{d.modelo_hardware || 'Teltonika FMB920 4G'}</strong> • Operadora: <strong className="text-slate-200">{d.operadora}</strong>
                    </p>
                  </div>

                  <div className="p-2 bg-slate-800 rounded-xl text-amber-400 border border-slate-700">
                    <Radio className="w-5 h-5" />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 p-3 mt-4 bg-slate-950 rounded-xl border border-slate-800 text-xs text-center font-mono">
                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase">Protocolo</span>
                    <strong className="text-sky-400 uppercase font-bold">{d.protocolo}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase">Porta TCP</span>
                    <strong className="text-white font-bold">{d.porta_servidor}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase">Chip SIM</span>
                    <strong className="text-slate-300 font-bold truncate block">{d.numero_chip_sim}</strong>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 pt-3">
                  <span>Último Pacote: {d.ultima_comunicacao}</span>
                  <span className="flex items-center gap-1 text-emerald-400 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" /> 4G LTE Ativo
                  </span>
                </div>
              </div>

              {/* Botão de Excluir Rastreador */}
              <div className="flex items-center justify-end pt-3 border-t border-slate-800/80">
                <button
                  onClick={() => setDispExcluindo(d)}
                  title="Excluir Rastreador"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 text-xs font-semibold rounded-lg border border-rose-500/20 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir Rastreador</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* MODAL DE CONFIRMAÇÃO DE EXCLUSÃO */}
      {dispExcluindo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl p-6 space-y-4 animate-scaleUp">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-2xl">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Excluir Rastreador</h3>
                <p className="text-xs text-slate-400">Esta ação desvinculará e excluirá o dispositivo</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Deseja realmente excluir o dispositivo de rastreamento com IMEI <strong className="text-white font-mono">{dispExcluindo.imei}</strong>?
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDispExcluindo(null)}
                disabled={excluindo}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmarExclusao}
                disabled={excluindo}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl shadow-lg shadow-rose-900/30 transition-all cursor-pointer"
              >
                {excluindo ? 'Excluindo...' : 'Sim, Excluir Rastreador'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
