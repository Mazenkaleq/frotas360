import React, { useState, useEffect } from 'react';
import { 
  Building2, 
  X, 
  AlertCircle, 
  CheckCircle2, 
  RefreshCw,
  Landmark,
  Building,
  User,
  ShieldCheck,
  Edit2
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { Tenant, TipoContaTenant, StatusEntidade } from '../types';

interface EditarTenantModalProps {
  isOpen: boolean;
  tenant: Tenant | null;
  onClose: () => void;
  onSuccess?: (tenantAtualizado: Tenant) => void;
}

export const EditarTenantModal: React.FC<EditarTenantModalProps> = ({
  isOpen,
  tenant,
  onClose,
  onSuccess
}) => {
  const { editarTenant } = useStore();

  const [razaoSocial, setRazaoSocial] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');
  const [cnpjCpf, setCnpjCpf] = useState('');
  const [emailContato, setEmailContato] = useState('');
  const [telefone, setTelefone] = useState('');
  const [tipoConta, setTipoConta] = useState<TipoContaTenant>('governo');
  const [plano, setPlano] = useState('enterprise');
  const [limiteVeiculos, setLimiteVeiculos] = useState<number>(30);
  const [tempoMinParadaMin, setTempoMinParadaMin] = useState<number>(3);
  const [raioParadaMetros, setRaioParadaMetros] = useState<number>(25);
  const [velocidadeParadoKmh, setVelocidadeParadoKmh] = useState<number>(2.0);
  const [status, setStatus] = useState<StatusEntidade>('ativo');

  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  useEffect(() => {
    if (tenant && isOpen) {
      setRazaoSocial(tenant.razao_social || tenant.nome || '');
      setNomeFantasia(tenant.nome_fantasia || tenant.nome || '');
      setCnpjCpf(tenant.cnpj_cpf || tenant.cnpj || '');
      setEmailContato(tenant.email_contato || '');
      setTelefone(tenant.telefone || '');
      setTipoConta(tenant.tipo_conta || 'governo');
      setPlano(tenant.plano || 'enterprise');
      setLimiteVeiculos(tenant.limite_veiculos || 20);
      setTempoMinParadaMin(Number(tenant.tempo_min_parada_min) || 3);
      setRaioParadaMetros(Number(tenant.raio_parada_metros) || 25);
      setVelocidadeParadoKmh(Number(tenant.velocidade_parado_kmh) || 2.0);
      setStatus(tenant.status || 'ativo');
      setErro(null);
      setSucesso(null);
    }
  }, [tenant, isOpen]);

  if (!isOpen || !tenant) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    const nomePrincipal = (nomeFantasia || razaoSocial).trim();
    const documento = cnpjCpf.trim();

    if (!nomePrincipal || !documento) {
      setErro('Informe ao menos a Razão Social ou Nome Fantasia, além do CNPJ/CPF.');
      return;
    }

    try {
      setSalvando(true);
      const atualizado = await editarTenant(tenant.id, {
        razao_social: (razaoSocial || nomePrincipal).trim(),
        nome_fantasia: (nomeFantasia || nomePrincipal).trim(),
        cnpj_cpf: documento,
        email_contato: emailContato.trim(),
        telefone: telefone.trim(),
        tipo_conta: tipoConta,
        plano: plano.trim(),
        limite_veiculos: Number(limiteVeiculos) || 20,
        tempo_min_parada_min: Number(tempoMinParadaMin) || 3,
        raio_parada_metros: Number(raioParadaMetros) || 25,
        velocidade_parado_kmh: Number(velocidadeParadoKmh) || 2.0,
        status: status
      });

      setSucesso(`Tenant "${atualizado.nome_fantasia || atualizado.razao_social}" atualizado com sucesso no Cloudflare D1!`);

      if (onSuccess) {
        onSuccess(atualizado);
      }

      setTimeout(() => {
        onClose();
        setSucesso(null);
      }, 1200);

    } catch (err: any) {
      console.error('[EditarTenantModal] Erro ao editar tenant no D1:', err);
      const msg = err?.message || 'Falha ao atualizar tenant no Cloudflare D1.';
      setErro(msg);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-xl overflow-hidden shadow-2xl my-6 animate-scaleUp">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-slate-800 bg-slate-950/80">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-400">
              <Edit2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Editar Tenant / Cliente SaaS</h3>
              <span className="text-[11px] text-sky-400 font-mono">
                Persistência UPDATE em tempo real no Cloudflare D1
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Alerta de Erro */}
        {erro && (
          <div className="mx-6 mt-4 p-3.5 bg-rose-500/15 border border-rose-500/40 rounded-xl text-rose-300 text-xs flex items-start gap-2.5 animate-fadeIn">
            <AlertCircle className="w-5 h-5 text-rose-400 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-bold text-white block uppercase tracking-wide">
                Erro ao Executar UPDATE no Cloudflare D1:
              </span>
              <span className="font-mono text-[11px] text-rose-200 block break-all">{erro}</span>
            </div>
          </div>
        )}

        {/* Alerta de Sucesso */}
        {sucesso && (
          <div className="mx-6 mt-4 p-3.5 bg-emerald-500/15 border border-emerald-500/40 rounded-xl text-emerald-300 text-xs flex items-center gap-2.5 animate-fadeIn">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
            <span className="font-bold">{sucesso}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Seletor Visual de Tipo de Conta */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 uppercase mb-2">
              Tipo de Conta / Perfil *
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setTipoConta('governo')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                  tipoConta === 'governo'
                    ? 'bg-sky-500/15 border-sky-500/60 shadow-lg shadow-sky-500/10'
                    : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                }`}
              >
                <Landmark className={`w-5 h-5 mb-1 ${tipoConta === 'governo' ? 'text-sky-400' : 'text-slate-400'}`} />
                <div>
                  <span className="text-xs font-bold text-white block">Prefeitura</span>
                  <span className="text-[10px] text-slate-400 block">Governo / CCO</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTipoConta('empresa')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                  tipoConta === 'empresa'
                    ? 'bg-amber-500/15 border-amber-500/60 shadow-lg shadow-amber-500/10'
                    : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                }`}
              >
                <Building className={`w-5 h-5 mb-1 ${tipoConta === 'empresa' ? 'text-amber-400' : 'text-slate-400'}`} />
                <div>
                  <span className="text-xs font-bold text-white block">Empresa</span>
                  <span className="text-[10px] text-slate-400 block">Frota Privada</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTipoConta('particular')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                  tipoConta === 'particular'
                    ? 'bg-emerald-500/15 border-emerald-500/60 shadow-lg shadow-emerald-500/10'
                    : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                }`}
              >
                <User className={`w-5 h-5 mb-1 ${tipoConta === 'particular' ? 'text-emerald-400' : 'text-slate-400'}`} />
                <div>
                  <span className="text-xs font-bold text-white block">Particular</span>
                  <span className="text-[10px] text-slate-400 block">Pessoa Física</span>
                </div>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Razão Social / Nome Oficial *
              </label>
              <input
                type="text"
                required
                value={razaoSocial}
                onChange={e => setRazaoSocial(e.target.value)}
                placeholder="Ex: Município de Campo Verde"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Nome Fantasia / Sigla
              </label>
              <input
                type="text"
                value={nomeFantasia}
                onChange={e => setNomeFantasia(e.target.value)}
                placeholder="Ex: Prefeitura de Campo Verde"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                {tipoConta === 'particular' ? 'CPF *' : 'CNPJ / Documento *'}
              </label>
              <input
                type="text"
                required
                value={cnpjCpf}
                onChange={e => setCnpjCpf(e.target.value)}
                placeholder="Ex: 00.000.000/0001-00"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Limite Máximo de Veículos Contratados *
              </label>
              <input
                type="number"
                required
                min={1}
                value={limiteVeiculos}
                onChange={e => setLimiteVeiculos(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Plano Contratado *
              </label>
              <select
                value={plano}
                onChange={e => setPlano(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary cursor-pointer"
              >
                <option value="basic">Basic (Até 10 veículos)</option>
                <option value="pro">Pro (Até 50 veículos)</option>
                <option value="enterprise">Enterprise / Governo CCO (Ilimitado/Personalizado)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Status da Conta *
              </label>
              <select
                value={status}
                onChange={e => setStatus(e.target.value as StatusEntidade)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary cursor-pointer"
              >
                <option value="ativo">🟢 Ativo (Operação Liberada)</option>
                <option value="suspenso">🟡 Suspenso (Acesso Bloqueado)</option>
                <option value="inativo">🔴 Inativo / Cancelado</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                E-mail de Contato
              </label>
              <input
                type="email"
                value={emailContato}
                onChange={e => setEmailContato(e.target.value)}
                placeholder="contato@empresa.com.br"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Telefone / Contato
              </label>
              <input
                type="text"
                value={telefone}
                onChange={e => setTelefone(e.target.value)}
                placeholder="(66) 3498-0000"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          {/* Critérios de Auditoria de Paradas & Ociosidade */}
          <div className="pt-3 border-t border-slate-800 space-y-3">
            <span className="text-xs font-bold text-amber-400 uppercase tracking-wider block">
              Critérios de Auditoria de Paradas &amp; Ociosidade
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Tempo Mín. Parada (min)
                </label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={tempoMinParadaMin}
                  onChange={e => setTempoMinParadaMin(Number(e.target.value))}
                  placeholder="3"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                />
                <span className="text-[10px] text-slate-500 mt-0.5 block">Padrão: 3 min</span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Raio da Parada (metros)
                </label>
                <input
                  type="number"
                  min={5}
                  max={500}
                  value={raioParadaMetros}
                  onChange={e => setRaioParadaMetros(Number(e.target.value))}
                  placeholder="25"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                />
                <span className="text-[10px] text-slate-500 mt-0.5 block">Padrão: 25 m</span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Vel. de Corte (km/h)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={15}
                  value={velocidadeParadoKmh}
                  onChange={e => setVelocidadeParadoKmh(Number(e.target.value))}
                  placeholder="2.0"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                />
                <span className="text-[10px] text-slate-500 mt-0.5 block">Padrão: 2.0 km/h</span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={salvando}
              className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvando}
              className="px-5 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg shadow-brand-primary/25 transition-all cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-50"
            >
              {salvando ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>{salvando ? 'Salvando no Cloudflare D1...' : 'Salvar Alterações'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
