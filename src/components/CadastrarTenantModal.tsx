import React, { useState } from 'react';
import { 
  Building2, 
  X, 
  AlertCircle, 
  CheckCircle2, 
  RefreshCw,
  Landmark,
  Building,
  User,
  ShieldCheck
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { d1Api } from '../services/d1Api';
import { Tenant, TipoContaTenant } from '../types';

interface CadastrarTenantModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (tenant: Tenant) => void;
}

export const CadastrarTenantModal: React.FC<CadastrarTenantModalProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  const { recarregarTenants, trocarTenant } = useStore();

  const [razaoSocial, setRazaoSocial] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');
  const [cnpjCpf, setCnpjCpf] = useState('');
  const [emailContato, setEmailContato] = useState('');
  const [telefone, setTelefone] = useState('');
  const [tipoConta, setTipoConta] = useState<TipoContaTenant>('governo');
  const [limiteVeiculos, setLimiteVeiculos] = useState<number>(30);
  const [gestorNome, setGestorNome] = useState('');
  const [gestorEmail, setGestorEmail] = useState('');
  const [gestorCargo, setGestorCargo] = useState('Secretário Municipal de Frotas');

  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  if (!isOpen) return null;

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
      const novo = await d1Api.criarTenant({
        nome: nomePrincipal,
        razao_social: (razaoSocial || nomePrincipal).trim(),
        nome_fantasia: (nomeFantasia || nomePrincipal).trim(),
        cnpj_cpf: documento,
        email_contato: emailContato.trim() || gestorEmail.trim() || `contato@${nomePrincipal.toLowerCase().replace(/[^a-z0-9]/g, '')}.com.br`,
        telefone: telefone.trim() || '(11) 3244-0000',
        plano: tipoConta === 'governo' ? 'Governo CCO' : tipoConta === 'empresa' ? 'Corporativo' : 'Individual',
        tipo_conta: tipoConta,
        limite_veiculos: Number(limiteVeiculos) || 20,
        usuario_gestor: gestorNome.trim() ? {
          nome: gestorNome.trim(),
          email: gestorEmail.trim(),
          cargo: gestorCargo.trim()
        } : undefined
      });

      // Atualiza lista global de tenants no Zustand
      await recarregarTenants();

      setSucesso(`Cliente / Órgão "${novo.nome_fantasia || novo.razao_social}" criado com sucesso no Cloudflare D1!`);

      // Limpa campos
      setRazaoSocial('');
      setNomeFantasia('');
      setCnpjCpf('');
      setEmailContato('');
      setTelefone('');
      setGestorNome('');
      setGestorEmail('');

      if (onSuccess) {
        onSuccess(novo);
      }

      setTimeout(() => {
        onClose();
        setSucesso(null);
      }, 1400);

    } catch (err: any) {
      console.error('[CadastrarTenantModal] Erro ao cadastrar tenant no D1:', err);
      const msg = err?.message || 'Falha ao registrar novo tenant no Cloudflare D1.';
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
            <div className="p-2 bg-brand-primary/10 border border-brand-primary/30 rounded-xl text-brand-primary">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Cadastrar Nova Empresa / Órgão</h3>
              <span className="text-[11px] text-sky-400 font-mono">Persistência direta no Cloudflare D1 (Multi-Perfil)</span>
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
                Erro Cloudflare D1:
              </span>
              <span className="font-mono text-[11px] text-rose-200 block break-all">{erro}</span>
              <span className="text-[10px] text-slate-400 block">
                Nenhum dado foi gravado localmente para preservar a integridade do banco remoto.
              </span>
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
              Tipo de Conta / Natureza do Cliente *
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setTipoConta('governo');
                  setGestorCargo('Secretário Municipal de Frotas');
                }}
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
                onClick={() => {
                  setTipoConta('empresa');
                  setGestorCargo('Gerente de Operações e Frota');
                }}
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
                onClick={() => {
                  setTipoConta('particular');
                  setGestorCargo('Proprietário do Veículo');
                }}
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
                placeholder={tipoConta === 'governo' ? 'Ex: Município de Campo Verde' : 'Ex: Logística Express Ltda'}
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
                placeholder={tipoConta === 'governo' ? 'Ex: Prefeitura de Campo Verde' : 'Ex: LogExpress'}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                {tipoConta === 'particular' ? 'CPF do Titular *' : 'CNPJ / Documento Oficial *'}
              </label>
              <input
                type="text"
                required
                value={cnpjCpf}
                onChange={e => setCnpjCpf(e.target.value)}
                placeholder={tipoConta === 'particular' ? '000.000.000-00' : '00.000.000/0001-00'}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Limite de Veículos
              </label>
              <input
                type="number"
                value={limiteVeiculos}
                onChange={e => setLimiteVeiculos(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                E-mail Institucional
              </label>
              <input
                type="email"
                value={emailContato}
                onChange={e => setEmailContato(e.target.value)}
                placeholder="contato@prefeitura.gov.br"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Telefone / WhatsApp
              </label>
              <input
                type="text"
                value={telefone}
                onChange={e => setTelefone(e.target.value)}
                placeholder="(66) 3419-0000"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          {/* Utilizador Gestor Inicial */}
          <div className="pt-3 border-t border-slate-800 space-y-3">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">
              Gestor Administrativo Inicial (Opcional)
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Nome do Gestor
                </label>
                <input
                  type="text"
                  value={gestorNome}
                  onChange={e => setGestorNome(e.target.value)}
                  placeholder="Ex: Secretário Roberto Silva"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  E-mail do Gestor
                </label>
                <input
                  type="email"
                  value={gestorEmail}
                  onChange={e => setGestorEmail(e.target.value)}
                  placeholder="gestor@prefeitura.gov.br"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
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
              <span>{salvando ? 'Gravando no Cloudflare D1...' : 'Criar Tenant no D1'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
