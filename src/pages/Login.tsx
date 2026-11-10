import React, { useState } from 'react';
import { 
  Lock, 
  Mail, 
  ArrowRight, 
  CheckCircle2, 
  AlertCircle,
  Sparkles,
  ShieldCheck
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useStore } from '../store/useStore';
import { supabase } from '../services/supabaseClient';
import { Usuario } from '../types';

async function compararSenhaSegura(senhaDigitada: string, senhaHashOuTexto?: string): Promise<boolean> {
  if (!senhaHashOuTexto) return false;

  // 1. Comparação direta texto plano
  if (senhaDigitada === senhaHashOuTexto) {
    return true;
  }

  // 2. Comparação com hash SHA-256 (hexadecimal)
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoder = new TextEncoder();
      const data = encoder.encode(senhaDigitada);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
      if (hashHex.toLowerCase() === senhaHashOuTexto.toLowerCase()) {
        return true;
      }
    }
  } catch (e) {
    console.warn('[Login] Falha ao computar SHA-256:', e);
  }

  return false;
}

export const Login: React.FC = () => {
  const { parametrizacao } = useTheme();
  const { login } = useStore();

  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [conectando, setConectando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    const emailLimpo = email.trim().toLowerCase();

    if (!emailLimpo || !senha) {
      setErro('Informe seu e-mail corporativo e a senha de acesso.');
      return;
    }

    try {
      setConectando(true);

      if (!supabase) {
        throw new Error('Cliente Supabase não inicializado. Verifique VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no arquivo .env.');
      }

      let usuarioFinal: Usuario | null = null;

      // 1. Tentar autenticação oficial Supabase Auth
      try {
        const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
          email: emailLimpo,
          password: senha
        });

        if (!authError && authData?.user) {
          // Busca registro complementar em public.usuarios
          const { data: userRow } = await supabase
            .from('usuarios')
            .select('*')
            .or(`id.eq.${authData.user.id},email.eq.${emailLimpo}`)
            .maybeSingle();

          if (userRow) {
            usuarioFinal = userRow as Usuario;
          } else {
            usuarioFinal = {
              id: authData.user.id,
              tenant_id: 'tenant-matriz-global',
              nome: authData.user.user_metadata?.nome || emailLimpo.split('@')[0],
              email: emailLimpo,
              status: 'ativo',
              criado_em: new Date().toISOString()
            };
          }
        }
      } catch (authErr) {
        console.warn('[Login] Supabase Auth signInWithPassword falhou, avaliando tabela usuarios:', authErr);
      }

      // 2. Fallback / Verificação direta na tabela public.usuarios (para confirmação de e-mail pendente ou credenciais locais)
      if (!usuarioFinal) {
        const { data: userRow, error: tableError } = await supabase
          .from('usuarios')
          .select('*')
          .eq('email', emailLimpo)
          .maybeSingle();

        if (tableError) {
          console.error('[Login] Erro ao consultar tabela usuarios:', tableError);
          throw new Error('Falha na comunicação com o banco de dados Supabase.');
        }

        if (!userRow) {
          throw new Error('E-mail corporativo ou credenciais não localizadas.');
        }

        const confere = await compararSenhaSegura(senha, userRow.senha_hash || userRow.senha);
        if (!confere) {
          throw new Error('E-mail ou senha incorretos.');
        }

        usuarioFinal = userRow as Usuario;
      }

      // 3. Buscar dados de tenant se disponíveis
      try {
        if (usuarioFinal.tenant_id) {
          const { data: tenantRow } = await supabase
            .from('tenants')
            .select('nome_oficial, nome_fantasia, tipo_conta')
            .eq('id', usuarioFinal.tenant_id)
            .maybeSingle();

          if (tenantRow) {
            usuarioFinal.nome_fantasia = tenantRow.nome_fantasia || tenantRow.nome_oficial;
            usuarioFinal.tipo_conta = tenantRow.tipo_conta;
          }
        }
      } catch {
        // Silencioso se tenant opcional
      }

      const isSuper = Boolean(
        usuarioFinal.is_superadmin === 1 || 
        usuarioFinal.is_superadmin === true || 
        usuarioFinal.perfil === 'superadmin' ||
        usuarioFinal.perfil_id === 'perfil-super-admin' ||
        usuarioFinal.perfil_id === 'perfil-master-01' ||
        emailLimpo === 'mazenkaleq@gmail.com'
      );

      usuarioFinal.is_superadmin = isSuper ? 1 : 0;
      if (isSuper) {
        usuarioFinal.perfil = 'superadmin';
      }

      setSucesso(
        isSuper
          ? `Acesso concedido como Super Administrador Master Global! Bem-vindo, ${usuarioFinal.nome}.`
          : `Acesso autenticado com sucesso! Bem-vindo, ${usuarioFinal.nome}.`
      );

      // Armazena na store Zustand e persiste sessão no localStorage
      await login(usuarioFinal);

      setTimeout(() => {
        window.location.href = '/';
      }, 700);

    } catch (err: any) {
      console.error('[Login] Falha durante autenticação no Supabase:', err);
      const mensagem = err?.message || 'Falha ao autenticar no Supabase.';
      setErro(mensagem);
    } finally {
      setConectando(false);
    }
  };

  const handlePreencherSuperadmin = () => {
    setEmail('mazenkaleq@gmail.com');
    setSenha('32771976Data');
    setErro(null);
  };

  return (
    <div className="min-h-screen bg-[#0b0f17] flex flex-col justify-center items-center p-4 relative overflow-hidden font-sans">
      {/* Background ambient lighting */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[550px] h-[550px] bg-brand-primary/10 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-10 right-10 w-[350px] h-[350px] bg-indigo-500/10 rounded-full blur-[120px] pointer-events-none" />

      <div className="w-full max-w-md bg-slate-900/80 border border-slate-800/90 rounded-3xl p-8 backdrop-blur-2xl shadow-2xl relative z-10 space-y-6 animate-fadeIn">
        {/* Header com Branding */}
        <div className="text-center space-y-2">
          {parametrizacao.logo_url ? (
            <img
              src={parametrizacao.logo_url}
              alt="Logo"
              className="w-14 h-14 rounded-2xl mx-auto object-cover border border-slate-700 shadow-lg shadow-sky-500/20"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-sky-500 to-indigo-600 flex items-center justify-center text-white font-black text-xl mx-auto shadow-lg shadow-sky-500/25 border border-white/20">
              360
            </div>
          )}
          <h1 className="text-2xl font-black text-white tracking-tight">
            {parametrizacao.nome_sistema || 'Frotas 360'}
          </h1>
          <p className="text-xs text-slate-400">
            Plataforma SaaS Multi-Tenant de Telemetria OBD2 4G & Gestão CCO
          </p>
        </div>

        {/* Mensagens de Sucesso ou Erro */}
        {sucesso && (
          <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-emerald-400 text-xs flex items-center gap-2.5 animate-fadeIn">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span className="font-medium leading-relaxed">{sucesso}</span>
          </div>
        )}

        {erro && (
          <div className="p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-2xl text-rose-400 text-xs flex items-center gap-2.5 animate-fadeIn">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span className="font-medium leading-relaxed">{erro}</span>
          </div>
        )}

        {/* Form de Acesso Dinâmico */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block">
              E-mail Corporativo
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
              <input
                id="input-email"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="nome@empresa.com.br ou prefeitura.gov.br"
                required
                disabled={conectando}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary transition-colors font-sans"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block">
              Senha de Acesso
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
              <input
                id="input-senha"
                type="password"
                value={senha}
                onChange={e => setSenha(e.target.value)}
                placeholder="Digite sua senha de acesso"
                required
                disabled={conectando}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary transition-colors font-sans"
              />
            </div>
          </div>

          <button
            id="btn-login-submit"
            type="submit"
            disabled={conectando}
            className="w-full py-3 bg-brand-primary hover:bg-brand-primary-hover text-white rounded-xl text-sm font-bold shadow-lg shadow-brand-primary/25 transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed"
          >
            {conectando ? (
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Autenticando no Supabase...</span>
              </div>
            ) : (
              <>
                <span>Acessar Plataforma CCO</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {/* Preenchimento Rápido em Ambiente Dev */}
        {import.meta.env.DEV && (
          <div className="pt-2 border-t border-slate-800/80 text-center">
            <button
              id="btn-preencher-superadmin"
              type="button"
              onClick={handlePreencherSuperadmin}
              className="inline-flex items-center gap-1.5 text-[11px] text-amber-400 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 px-3 py-1.5 rounded-lg transition-all cursor-pointer font-medium"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Preencher Superadmin (mazenkaleq@gmail.com)</span>
            </button>
          </div>
        )}

        {/* Rodapé de Conexão */}
        <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500">
          <span className="flex items-center gap-1.5 text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> 🔒 Autenticação Supabase Auth | TLS 1.3 Criptografado
          </span>
          <span className="flex items-center gap-1 text-emerald-400 font-medium">
            <CheckCircle2 className="w-3 h-3" /> Conectado
          </span>
        </div>
      </div>
    </div>
  );
};
