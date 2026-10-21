import React, { useState, useEffect } from 'react';
import { 
  X, 
  UserCheck, 
  Mail, 
  Lock, 
  ShieldCheck, 
  Building, 
  Landmark, 
  Eye, 
  EyeOff, 
  Key, 
  AlertCircle, 
  CheckCircle2,
  Sparkles
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { Usuario } from '../types';

interface CadastrarUsuarioModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (usuario: Usuario, modoEdicao: boolean) => void;
  usuarioParaEditar?: Usuario | null;
}

export const CadastrarUsuarioModal: React.FC<CadastrarUsuarioModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  usuarioParaEditar
}) => {
  const { 
    tenantAtual, 
    tenantAtivo,
    tenantAtivoId, 
    perfis, 
    departamentos, 
    salvarUsuario, 
    editarUsuario 
  } = useStore();

  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [perfil, setPerfil] = useState('');
  const [departamentoId, setDepartamentoId] = useState('');
  const [ativo, setAtivo] = useState<number>(1);

  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const isEdicao = Boolean(usuarioParaEditar);
  const activeTenant = tenantAtivo || tenantAtual;
  const tipoConta = activeTenant?.tipo_conta || 'governo';
  const targetTid = activeTenant?.id || tenantAtivoId;

  // Preenche dados ao abrir para edição ou limpa para novo cadastro
  useEffect(() => {
    if (!isOpen) return;

    setErro(null);
    setMostrarSenha(false);

    if (usuarioParaEditar) {
      setNome(usuarioParaEditar.nome || '');
      setEmail(usuarioParaEditar.email || '');
      setSenha(''); // Senha vazia na edição significa manter a atual
      setPerfil(usuarioParaEditar.perfil || usuarioParaEditar.perfil_id ? String(usuarioParaEditar.perfil || usuarioParaEditar.perfil_id) : (perfis[0]?.nome_perfil || 'Operador CCO'));
      setDepartamentoId(usuarioParaEditar.departamento_id ? String(usuarioParaEditar.departamento_id) : '');
      setAtivo(usuarioParaEditar.ativo !== undefined ? (Number(usuarioParaEditar.ativo) === 1 ? 1 : 0) : 1);
    } else {
      setNome('');
      setEmail('');
      setSenha('');
      // Seleciona o primeiro perfil não-superadmin disponível como padrão
      const perfilPadrao = perfis.find(p => !p.is_superadmin)?.nome_perfil || perfis[0]?.nome_perfil || 'Operador CCO';
      setPerfil(perfilPadrao);
      setDepartamentoId('');
      setAtivo(1);
    }
  }, [isOpen, usuarioParaEditar, perfis]);

  if (!isOpen) return null;

  const gerarSenhaAleatoria = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%';
    let pass = '';
    for (let i = 0; i < 10; i++) {
      pass += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setSenha(pass);
    setMostrarSenha(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);

    const nomeTrim = nome.trim();
    const emailTrim = email.trim().toLowerCase();

    if (!nomeTrim) {
      setErro('Informe o nome completo do operador.');
      return;
    }

    if (!emailTrim || !emailTrim.includes('@')) {
      setErro('Informe um e-mail corporativo válido para acesso.');
      return;
    }

    if (!isEdicao && (!senha || senha.length < 4)) {
      setErro('A senha inicial de acesso deve conter ao menos 4 caracteres.');
      return;
    }

    try {
      setSalvando(true);

      if (isEdicao && usuarioParaEditar) {
        await editarUsuario(usuarioParaEditar.id, {
          nome: nomeTrim,
          email: emailTrim,
          perfil,
          departamento_id: departamentoId || null,
          ativo,
          ...(senha.trim() ? { senha: senha.trim() } : {})
        });

        const usuarioAtualizado: Usuario = {
          ...usuarioParaEditar,
          nome: nomeTrim,
          email: emailTrim,
          perfil,
          departamento_id: departamentoId || null,
          ativo,
          status: ativo === 1 ? 'ativo' : 'inativo'
        };

        onSuccess(usuarioAtualizado, true);
        onClose();
      } else {
        const novo = await salvarUsuario({
          tenant_id: targetTid,
          nome: nomeTrim,
          email: emailTrim,
          senha: senha.trim(),
          perfil,
          departamento_id: departamentoId || null,
          ativo
        });

        onSuccess(novo, false);
        onClose();
      }
    } catch (err: any) {
      console.error('Erro ao salvar usuário no D1:', err);
      setErro(err?.message || 'Falha ao persistir usuário no Cloudflare D1.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto animate-fadeIn">
      <div className="bg-slate-900 border border-slate-700/80 rounded-3xl w-full max-w-xl overflow-hidden shadow-2xl my-6 animate-scaleUp">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between p-6 border-b border-slate-800 bg-slate-950/80">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-brand-primary/10 border border-brand-primary/30 rounded-xl text-brand-primary">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white tracking-tight">
                {isEdicao ? 'Editar Usuário & Operador' : 'Cadastrar Novo Usuário / Operador'}
              </h3>
              <p className="text-xs text-slate-400">
                Credencial de login, controle de acesso RBAC e alocação departamental
              </p>
            </div>
          </div>
          <button
            id="btn-fechar-modal-usuario"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Alerta de Erro */}
        {erro && (
          <div className="mx-6 mt-4 p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-2xl text-rose-400 text-xs flex items-center justify-between gap-2.5 animate-fadeIn">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{erro}</span>
            </div>
            <button onClick={() => setErro(null)} className="p-1 hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Badge de Entidade / Tenant Amarrado Automaticamente */}
          <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-2xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {tipoConta === 'governo' ? (
                <Landmark className="w-4 h-4 text-sky-400" />
              ) : (
                <Building className="w-4 h-4 text-amber-400" />
              )}
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
                  Tenant Selecionado:
                </span>
                <span id="badge-tenant-selecionado" className="text-xs font-bold text-white">
                  {activeTenant?.nome_fantasia || activeTenant?.razao_social || activeTenant?.nome || 'Entidade Ativa'}
                </span>
              </div>
            </div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
              tenant_id: {targetTid ? String(targetTid).substring(0, 12) : 'master'}
            </span>
          </div>

          {/* Nome Completo */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
              Nome Completo do Usuário *
            </label>
            <input
              type="text"
              required
              value={nome}
              onChange={e => setNome(e.target.value)}
              placeholder="Ex: João da Silva / Fiscal Mariana"
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary transition-colors"
            />
          </div>

          {/* E-mail Corporativo */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
              E-mail Corporativo de Acesso (Chave de Login) *
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
              <input
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="operador@orgao.gov.br ou usuario@empresa.com"
                className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary transition-colors"
              />
            </div>
          </div>

          {/* Senha Inicial / Redefinição com Toggle e Gerador Automático */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-300 uppercase">
                {isEdicao ? 'Redefinir Senha de Acesso (Opcional)' : 'Senha de Acesso Inicial *'}
              </label>
              <button
                type="button"
                onClick={gerarSenhaAleatoria}
                className="text-[11px] text-brand-primary hover:text-brand-primary-hover flex items-center gap-1 cursor-pointer font-medium"
              >
                <Sparkles className="w-3 h-3" />
                <span>Gerar Senha Forte</span>
              </button>
            </div>
            <div className="relative">
              <Key className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
              <input
                type={mostrarSenha ? 'text' : 'password'}
                required={!isEdicao}
                value={senha}
                onChange={e => setSenha(e.target.value)}
                placeholder={isEdicao ? 'Deixe em branco para manter a senha atual' : 'Digite ou gere a senha inicial (ex: 123456)'}
                className="w-full pl-10 pr-10 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary transition-colors"
              />
              <button
                type="button"
                onClick={() => setMostrarSenha(!mostrarSenha)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-white p-0.5"
                title={mostrarSenha ? 'Ocultar senha' : 'Exibir senha'}
              >
                {mostrarSenha ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {isEdicao && (
              <span className="text-[10px] text-slate-500 mt-1 block">
                Preencha apenas se desejar redefinir a senha do operador.
              </span>
            )}
          </div>

          {/* Grid: Perfil RBAC & Departamento */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Perfil RBAC Dinâmico */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                Perfil de Acesso (RBAC) *
              </label>
              <div className="relative">
                <select
                  required
                  value={perfil}
                  onChange={e => setPerfil(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary transition-colors cursor-pointer"
                >
                  {perfis.map(p => (
                    <option key={p.id} value={p.nome_perfil}>
                      {p.nome_perfil} {Boolean(p.is_superadmin) ? '(Superadmin Global)' : ''}
                    </option>
                  ))}
                  {perfis.length === 0 && (
                    <>
                      <option value="Operador CCO - Apenas Mapa">Operador CCO - Apenas Mapa</option>
                      <option value="Gestor de Frota">Gestor de Frota</option>
                      <option value="Fiscal Municipal">Fiscal Municipal</option>
                    </>
                  )}
                </select>
              </div>
            </div>

            {/* Secretaria / Departamento Alocado */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                {tipoConta === 'governo' ? 'Secretaria Municipal Alocada' : 'Filial / Centro de Custo'}
              </label>
              <select
                value={departamentoId}
                onChange={e => setDepartamentoId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary transition-colors cursor-pointer"
              >
                <option value="">Acesso Geral (Todas as Secretarias)</option>
                {departamentos.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.sigla} — {d.nome}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Status Ativo / Inativo */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 uppercase mb-1.5">
              Status da Conta
            </label>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 cursor-pointer bg-slate-950 px-3 py-2 rounded-xl border border-slate-800 text-xs">
                <input
                  type="radio"
                  name="status_usuario"
                  checked={ativo === 1}
                  onChange={() => setAtivo(1)}
                  className="text-emerald-500 focus:ring-0"
                />
                <span className="flex items-center gap-1.5 font-semibold text-emerald-400">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  Ativo (Pode Acessar)
                </span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer bg-slate-950 px-3 py-2 rounded-xl border border-slate-800 text-xs">
                <input
                  type="radio"
                  name="status_usuario"
                  checked={ativo === 0}
                  onChange={() => setAtivo(0)}
                  className="text-rose-500 focus:ring-0"
                />
                <span className="flex items-center gap-1.5 font-semibold text-rose-400">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  Inativo (Acesso Bloqueado)
                </span>
              </label>
            </div>
          </div>

          {/* Rodapé e Botões de Submissão */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={salvando}
              className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvando}
              className="px-5 py-2.5 bg-brand-primary hover:bg-brand-primary-hover active:scale-95 text-white text-xs font-bold rounded-xl shadow-lg shadow-brand-primary/25 transition-all cursor-pointer flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{salvando ? 'Gravando no Cloudflare D1...' : (isEdicao ? 'Salvar Alterações' : 'Concluir Cadastro')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
