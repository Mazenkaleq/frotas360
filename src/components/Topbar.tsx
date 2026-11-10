import React, { useState, useEffect, useRef } from 'react';
import { 
  Menu, 
  Clock, 
  Shield, 
  LogOut,
  Landmark,
  Building,
  User,
  ChevronDown,
  Plus,
  Check,
  Building2
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { useTheme } from '../context/ThemeContext';
import { CadastrarTenantModal } from './CadastrarTenantModal';

interface TopbarProps {
  onToggleMobileMenu?: () => void;
  paginaAtiva?: string;
  setPaginaAtiva?: (pagina: string) => void;
}

export function Topbar({ onToggleMobileMenu, setPaginaAtiva }: TopbarProps = {}) {
  const { 
    tenantAtual, 
    tenantAtivo,
    tenantAtivoId,
    setTenantAtivo,
    setTenantAtivoId,
    recarregarDadosDoTenant,
    tenantsDisponiveis, 
    trocarTenant, 
    perfis, 
    perfilAtivoId, 
    setPerfilAtivoId,
    usuarioAtual,
    logout
  } = useStore();
  const { parametrizacao } = useTheme();

  const currentTenant = tenantAtivo || tenantAtual;

  const [horaAtual, setHoraAtual] = useState<string>('');
  const [dropdownTenantAberto, setDropdownTenantAberto] = useState(false);
  const [modalNovoTenantAberto, setModalNovoTenantAberto] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setHoraAtual(now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Fechar dropdown ao clicar fora
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownTenantAberto(false);
      }
    };
    if (dropdownTenantAberto) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [dropdownTenantAberto]);

  const getIniciais = (nome?: string | null) => {
    if (!nome || typeof nome !== 'string') return 'SA';
    const partes = (nome || '').trim().split(' ').filter(Boolean);
    if (partes.length === 0) return 'SA';
    if (partes.length === 1) return (partes[0] || 'SA').slice(0, 2).toUpperCase();
    const p1 = partes[0]?.[0] || 'S';
    const p2 = partes[partes.length - 1]?.[0] || 'A';
    return (p1 + p2).toUpperCase() || 'SA';
  };

  const handleLogout = () => {
    logout();
    window.location.href = '/login';
  };

  const getTipoContaBadge = () => {
    const tipo = currentTenant?.tipo_conta || 'governo';
    if (tipo === 'governo') {
      return {
        label: 'Governo / Prefeitura',
        icon: <Landmark className="w-3.5 h-3.5 text-sky-400" />,
        color: 'bg-sky-500/10 text-sky-400 border-sky-500/30'
      };
    }
    if (tipo === 'particular') {
      return {
        label: 'Pessoa Física',
        icon: <User className="w-3.5 h-3.5 text-emerald-400" />,
        color: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
      };
    }
    return {
      label: 'Empresa Privada',
      icon: <Building className="w-3.5 h-3.5 text-amber-400" />,
      color: 'bg-amber-500/10 text-amber-400 border-amber-500/30'
    };
  };

  const isSuperAdmin = Boolean(
    usuarioAtual?.perfil === 'superadmin' ||
    usuarioAtual?.is_superadmin === 1 ||
    usuarioAtual?.is_superadmin === true ||
    usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com'
  );

  const badge = getTipoContaBadge();

  return (
    <>
      <header className="h-16 bg-[#0b0f17] border-b border-[#1f2937] px-4 lg:px-6 flex items-center justify-between sticky top-0 z-30">
        {/* Lado Esquerdo: Botão Mobile, Seletor de Tenant & Tipo de Conta */}
        <div className="flex items-center gap-3">
          {onToggleMobileMenu && (
            <button
              onClick={onToggleMobileMenu}
              className="p-2 rounded-xl text-slate-400 hover:text-white bg-slate-900 border border-slate-800 lg:hidden cursor-pointer"
              title="Menu de navegação"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}

          {/* Seletor Rápido de Tenant Multi-Perfil com Dropdown Interativo (apenas Superadmin pode alternar) */}
          <div className="relative" ref={dropdownRef}>
            {isSuperAdmin ? (
              <button
                id="btn-tenant-selector-topbar"
                onClick={() => setDropdownTenantAberto(!dropdownTenantAberto)}
                className="flex items-center gap-2 p-1.5 sm:px-2.5 sm:py-1.5 bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 rounded-xl transition-all cursor-pointer text-left group"
                title="Clique para alternar ou cadastrar novas empresas/prefeituras"
              >
                <div className="p-1.5 bg-slate-950 rounded-lg border border-slate-800 text-slate-300 hidden sm:flex">
                  {badge.icon}
                </div>

                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-white group-hover:text-brand-primary transition-colors max-w-[140px] sm:max-w-[200px] md:max-w-[240px] truncate">
                      {currentTenant?.nome_fantasia || currentTenant?.razao_social || 'Selecionar Entidade'}
                    </span>
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${dropdownTenantAberto ? 'rotate-180 text-brand-primary' : ''}`} />
                    
                    <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full border hidden md:inline-flex items-center gap-1 ${badge.color}`}>
                      {badge.label}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono hidden sm:block">
                    CNPJ/CPF: {currentTenant?.cnpj_cpf || currentTenant?.cnpj || '00.000.000/0001-00'}
                  </div>
                </div>
              </button>
            ) : (
              <div className="flex items-center gap-2 p-1.5 sm:px-2.5 sm:py-1.5 bg-slate-900/90 border border-slate-800 rounded-xl text-left select-none">
                <div className="p-1.5 bg-slate-950 rounded-lg border border-slate-800 text-slate-300 hidden sm:flex">
                  {badge.icon}
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-white max-w-[140px] sm:max-w-[200px] md:max-w-[240px] truncate">
                      {currentTenant?.nome_fantasia || currentTenant?.razao_social || 'Minha Organização'}
                    </span>
                    <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full border hidden md:inline-flex items-center gap-1 ${badge.color}`}>
                      {badge.label}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono hidden sm:block">
                    CNPJ/CPF: {currentTenant?.cnpj_cpf || currentTenant?.cnpj || '00.000.000/0001-00'}
                  </div>
                </div>
              </div>
            )}

            {/* Menu Dropdown de Tenants com Divisor e Botão de Novo Tenant (Estritamente Superadmin) */}
            {isSuperAdmin && dropdownTenantAberto && (
              <div className="absolute top-full left-0 mt-2 w-80 sm:w-96 bg-slate-950/95 border border-slate-800 rounded-2xl shadow-2xl shadow-black/80 backdrop-blur-xl p-2 z-50 animate-scaleUp">
                <div className="p-2 border-b border-slate-800/80 flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Organizações & Frotas ({tenantsDisponiveis.length})
                  </span>
                  <span className="text-[10px] text-emerald-400 font-mono font-bold">
                    SUPABASE NATIVO
                  </span>
                </div>

                {/* Lista com Scroll */}
                <div className="max-h-60 overflow-y-auto py-1 space-y-1">
                  {tenantsDisponiveis.map(t => {
                    const isAtivo = String(t.id) === String(currentTenant?.id);
                    const icon = t.tipo_conta === 'governo'
                      ? <Landmark className="w-4 h-4 text-sky-400" />
                      : t.tipo_conta === 'particular'
                      ? <User className="w-4 h-4 text-emerald-400" />
                      : <Building className="w-4 h-4 text-amber-400" />;

                    const tipoNome = t.tipo_conta === 'governo'
                      ? 'Governo'
                      : t.tipo_conta === 'particular'
                      ? 'Particular'
                      : 'Empresa';

                    return (
                      <button
                        key={t.id}
                        onClick={() => {
                          setTenantAtivo(t); // Atualiza objeto completo: id, razao_social, nome_fantasia, cnpj_cpf
                          setTenantAtivoId(t.id);
                          setDropdownTenantAberto(false);
                          recarregarDadosDoTenant(t.id); // Recarrega viaturas, secretarias, condutores e usuários
                        }}
                        className={`w-full flex items-center justify-between p-2.5 rounded-xl text-left transition-all cursor-pointer ${
                          isAtivo
                            ? 'bg-brand-primary/15 border border-brand-primary/40 text-white'
                            : 'hover:bg-slate-900 text-slate-300 border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="p-1.5 bg-slate-900 rounded-lg border border-slate-800 flex-shrink-0">
                            {icon}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold truncate text-white">
                              {t.nome_fantasia || t.razao_social || t.nome}
                            </p>
                            <span className="text-[10px] text-slate-500 font-mono block">
                              {t.cnpj_cpf || t.cnpj || 'Sem documento'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                            t.tipo_conta === 'governo'
                              ? 'bg-sky-500/10 text-sky-400'
                              : t.tipo_conta === 'particular'
                              ? 'bg-emerald-500/10 text-emerald-400'
                              : 'bg-amber-500/10 text-amber-400'
                          }`}>
                            {tipoNome}
                          </span>
                          {isAtivo && <Check className="w-4 h-4 text-brand-primary" />}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Divisor & Botão de Criação Conforme Requisitado */}
                {isSuperAdmin && (
                  <div className="pt-1.5 border-t border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => {
                        setDropdownTenantAberto(false);
                        setModalNovoTenantAberto(true);
                      }}
                      className="w-full flex items-center justify-center gap-2 px-3 py-2.5 bg-brand-primary/10 hover:bg-brand-primary text-brand-primary hover:text-white rounded-xl text-xs font-bold border border-brand-primary/30 transition-all cursor-pointer shadow-sm group"
                    >
                      <Plus className="w-4 h-4 transition-transform group-hover:scale-110" />
                      <span>+ Cadastrar Nova Empresa / Órgão</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

      {/* Lado Direito: Indicador de Motor, Relógio, Perfil RBAC, Usuário e Botão Sair */}
      <div className="flex items-center gap-3 md:gap-4">
        {/* Indicador de Motor de Dados no Cabeçalho */}
        <div className="hidden xl:flex items-center gap-1.5 text-[11px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-xl">
          <span className="font-bold">Motor de Dados: [ SUPABASE NATIVO EXCLUSIVO ]</span>
        </div>

        {/* Relógio CCO UTC-3 */}
        <div className="hidden lg:flex items-center gap-2 text-xs font-mono text-slate-300 bg-slate-900/80 px-3 py-1.5 rounded-xl border border-slate-800">
          <Clock className="w-3.5 h-3.5 text-brand-primary animate-spin-slow" />
          <span>{horaAtual}</span>
        </div>

        {/* Perfil RBAC Informativo Fixo (Sem dropdown interativo - Previne Privilege Escalation) */}
        <div className="hidden sm:flex items-center gap-2 bg-slate-900/90 px-3 py-1.5 rounded-xl border border-slate-800 select-none">
          <Shield className="w-3.5 h-3.5 text-brand-primary" />
          <span className="text-xs text-slate-400 font-semibold hidden md:inline">Perfil:</span>
          <span className="text-xs font-bold text-white max-w-[160px] truncate">
            {isSuperAdmin
              ? 'Super Administrador'
              : (perfis || []).find(p =>
                  String(p.id) === String(usuarioAtual?.perfil_id) ||
                  String(p.id) === String(usuarioAtual?.perfil) ||
                  p.nome_perfil.toLowerCase() === String(usuarioAtual?.perfil || '').toLowerCase()
                )?.nome_perfil || usuarioAtual?.perfil || usuarioAtual?.cargo || 'Operador CCO'}
          </span>
          {isSuperAdmin && (
            <span className="px-1.5 py-0.2 text-[9px] font-black uppercase bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded">
              SUPER
            </span>
          )}
        </div>

        {/* Informações do Usuário */}
        <div className="text-right hidden sm:block border-l border-slate-800/80 pl-3">
          <p className="text-sm font-semibold text-white leading-tight">
            {usuarioAtual?.nome || 'Usuário Autenticado'}
          </p>
          <p className="text-xs text-emerald-400 font-medium">
            {isSuperAdmin
              ? (usuarioAtual?.cargo || 'Super Administrador Master Global')
              : (usuarioAtual?.cargo || usuarioAtual?.perfil || 'Operador CCO')}
          </p>
        </div>

        {/* Avatar com Iniciais */}
        <div className="w-10 h-10 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-sm font-bold text-slate-200 shadow-md">
          {getIniciais(usuarioAtual?.nome)}
        </div>

        {/* Botão de Sair (Logout) idêntico ao modelo */}
        <button
          id="btn-logout-topbar"
          onClick={handleLogout}
          title="Encerrar Sessão / Sair"
          className="w-10 h-10 rounded-full bg-slate-800/60 hover:bg-rose-500/10 border border-slate-700 hover:border-rose-500/30 flex items-center justify-center text-slate-300 hover:text-rose-400 transition-colors focus:outline-none cursor-pointer"
        >
          <LogOut className="w-4 h-4 ml-0.5" />
        </button>
      </div>
    </header>

    <CadastrarTenantModal
      isOpen={modalNovoTenantAberto}
      onClose={() => setModalNovoTenantAberto(false)}
      onSuccess={novo => {
        trocarTenant(novo.id);
        if (setPaginaAtiva) {
          setPaginaAtiva('tenants');
        }
      }}
    />
  </>
  );
}
