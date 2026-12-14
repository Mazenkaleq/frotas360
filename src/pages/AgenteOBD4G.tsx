import React, { useState, useEffect } from 'react';
import { Smartphone, Download, CheckCircle, Car, ArrowRight, ShieldCheck, AlertCircle } from 'lucide-react';
import { supabase, isSupabaseConfigured } from '../services/supabaseClient';
import { Veiculo } from '../types';

export const AgenteOBD4G: React.FC = () => {
  const [tenantId, setTenantId] = useState<string>('');
  const [motoristaId, setMotoristaId] = useState<string>('');
  const [motoristaNome, setMotoristaNome] = useState<string>('');
  const [veiculosCompartilhados, setVeiculosCompartilhados] = useState<Veiculo[]>([]);
  const [veiculoSelecionado, setVeiculoSelecionado] = useState<string>('');
  const [carregando, setCarregando] = useState(true);
  const [checkinSucesso, setCheckinSucesso] = useState(false);
  const [processandoCheckin, setProcessandoCheckin] = useState(false);
  const [erroMsg, setErroMsg] = useState<string | null>(null);

  // Detecta se o dispositivo é Android ou iOS
  const userAgent = typeof navigator !== 'undefined' ? (navigator.userAgent || navigator.vendor || (window as any).opera || '') : '';
  const isAndroid = /android/i.test(userAgent);
  const isIOS = /iPad|iPhone|iPod/.test(userAgent) && !(window as any).MSStream;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('t') || '';
    const m = params.get('m') || '';
    setTenantId(t);
    setMotoristaId(m);

    async function carregarDados() {
      try {
        setCarregando(true);
        if (isSupabaseConfigured && supabase) {
          // Busca nome do motorista
          if (m) {
            const { data: mot } = await supabase
              .from('motoristas')
              .select('nome')
              .eq('id', m)
              .maybeSingle();
            if (mot?.nome) setMotoristaNome(mot.nome);
          }

          // Busca viaturas de uso compartilhado
          let q = supabase
            .from('veiculos')
            .select('*')
            .eq('status', 'ativo');

          if (t) {
            q = q.eq('tenant_id', t);
          }

          const { data: veics } = await q;
          if (veics) {
            const compartilhados = veics.filter((v: any) =>
              v.viatura_compartilhada === 1 ||
              v.viatura_compartilhada === true ||
              v.uso_compartilhado === 1 ||
              v.uso_compartilhado === true
            );
            setVeiculosCompartilhados(compartilhados);
            if (compartilhados.length > 0) {
              setVeiculoSelecionado(String(compartilhados[0].id));
            }
          }
        }
      } catch (err: any) {
        console.warn('[AgenteOBD4G] Erro ao carregar dados:', err);
      } finally {
        setCarregando(false);
      }
    }

    carregarDados();
  }, []);

  const handleDownloadApk = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = document.createElement('a');
    link.href = `${origin}/download/frotas360.apk?t=${encodeURIComponent(tenantId)}&m=${encodeURIComponent(motoristaId)}&tenant_id=${encodeURIComponent(tenantId)}&motorista_id=${encodeURIComponent(motoristaId)}`;
    link.download = 'frotas360-agente-obd4g.apk';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCheckinRapido = async () => {
    if (!veiculoSelecionado) {
      setErroMsg('Selecione uma viatura para realizar o check-in.');
      return;
    }

    try {
      setProcessandoCheckin(true);
      setErroMsg(null);

      if (isSupabaseConfigured && supabase) {
        const agoraIso = new Date().toISOString();
        const novaSessaoId = `sess-obd4g-${Date.now()}`;

        // 1. Cria ou registra sessão ativa da viatura compartilhada (colunas reais de public.sessoes_viatura)
        const { error: errSess } = await supabase.from('sessoes_viatura').insert([{
          id: novaSessaoId,
          tenant_id: tenantId || 'tenant-pmcv',
          veiculo_id: veiculoSelecionado,
          motorista_id: motoristaId || null,
          status_sessao: 'ATIVA',
          iniciado_em: agoraIso,
          hodometro_inicial: 0,
          distancia_gps_m: 0,
          distancia_obd_m: 0,
          distancia_final_m: 0,
          distancia_total_km: 0,
          qualidade_medicao: 'OBD2_4G_NATIVO',
          dados_fechamento: motoristaNome ? { motorista_nome: motoristaNome } : {}
        }]);
        if (errSess) throw errSess;

        // 2. Atualiza motorista ativo na viatura
        await supabase.from('veiculos').update({
          motorista_ativo_id: motoristaId || null,
          motorista_ativo_nome: motoristaNome || null,
          status_operacional: 'em_transito',
          ultima_atualizacao: agoraIso
        }).eq('id', veiculoSelecionado);

        setCheckinSucesso(true);
      }
    } catch (e: any) {
      setErroMsg(`Falha no Check-in: ${e?.message || 'Erro inesperado'}`);
    } finally {
      setProcessandoCheckin(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070b12] text-white flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex p-3 bg-sky-500/10 border border-sky-500/30 rounded-2xl text-sky-400">
            <Smartphone className="w-8 h-8" />
          </div>
          <h1 className="text-xl font-bold tracking-tight">Agente OBD2 4G</h1>
          <p className="text-xs text-slate-400">
            Identificação de Condutor para Viaturas Compartilhadas
          </p>
          {motoristaNome && (
            <div className="inline-block px-3 py-1 bg-sky-500/20 border border-sky-500/30 rounded-full text-xs font-bold text-sky-300">
              Condutor: {motoristaNome}
            </div>
          )}
        </div>

        {erroMsg && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{erroMsg}</span>
          </div>
        )}

        {/* FLUXO ANDROID: DOWNLOAD DO APK DIRETO */}
        {isAndroid && (
          <div className="space-y-4 bg-slate-950/60 p-5 rounded-2xl border border-slate-800">
            <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold uppercase tracking-wider">
              <Download className="w-4 h-4" />
              <span>Instalação do Agente no Android</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Baixe o APK nativo pré-configurado com sua identificação funcional. Ao entrar no carro com o rastreador OBD2 4G, seu turno será atribuído de forma instantânea.
            </p>
            <button
              onClick={handleDownloadApk}
              className="w-full py-3.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-bold text-sm rounded-xl shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Baixar APK do Agente OBD2 4G</span>
            </button>
          </div>
        )}

        {/* FLUXO IOS OU CHECK-IN WEB: ASSUMIR VIATURA COMPARTILHADA (1 TOQUE) */}
        {(!isAndroid || isIOS) && (
          <div className="space-y-4 bg-slate-950/60 p-5 rounded-2xl border border-slate-800">
            <div className="flex items-center gap-2 text-sky-400 text-xs font-bold uppercase tracking-wider">
              <Car className="w-4 h-4" />
              <span>Check-in Rápido de Viatura (iOS / Web)</span>
            </div>

            {checkinSucesso ? (
              <div className="p-4 bg-emerald-500/15 border border-emerald-500/30 rounded-xl text-center space-y-2">
                <CheckCircle className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-sm font-bold text-emerald-300">Viatura Assumida com Sucesso!</p>
                <p className="text-xs text-slate-400">
                  Os trajetos transmitidos pelo rastreador 4G agora estão associados à sua escala funcional.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Selecione a Viatura Compartilhada:
                  </label>
                  <select
                    value={veiculoSelecionado}
                    onChange={e => setVeiculoSelecionado(e.target.value)}
                    disabled={carregando || veiculosCompartilhados.length === 0}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500"
                  >
                    {veiculosCompartilhados.length === 0 ? (
                      <option value="">Nenhuma viatura compartilhada ativa</option>
                    ) : (
                      veiculosCompartilhados.map(v => (
                        <option key={v.id} value={v.id}>
                          {v.placa} — {v.modelo}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <button
                  onClick={handleCheckinRapido}
                  disabled={processandoCheckin || !veiculoSelecionado}
                  className="w-full py-3.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white font-bold text-sm rounded-xl shadow-lg shadow-sky-500/20 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{processandoCheckin ? 'Registrando Turno...' : 'Assumir Viatura (Check-in 1 Toque)'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        <div className="text-center pt-2">
          <a
            href="/login"
            className="text-xs text-slate-500 hover:text-slate-400 flex items-center justify-center gap-1"
          >
            <span>Voltar ao painel principal</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
};
