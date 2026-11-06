import React, { useState, useEffect, useRef } from 'react';
import { 
  Activity, 
  Truck, 
  Cpu, 
  History, 
  AlertTriangle, 
  Palette, 
  ShieldCheck, 
  Car,
  Landmark,
  Building,
  Building2,
  Users,
  Database,
  ChevronDown,
  Check
} from 'lucide-react';
import { dbRouter, DatabaseProvider } from '../services/fleetDatabaseRouter';
import { useTheme } from '../context/ThemeContext';
import { useStore, checkPermission } from '../store/useStore';
import { ModuloChave } from '../types';
import { getFullVersionString } from '../version';

interface SidebarProps {
  paginaAtiva: string;
  setPaginaAtiva: (pagina: string) => void;
  isOpenMobile: boolean;
  setIsOpenMobile: (open: boolean) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  paginaAtiva,
  setPaginaAtiva,
  isOpenMobile,
  setIsOpenMobile
}) => {
  const { parametrizacao } = useTheme();
  const [dbProvider, setDbProvider] = useState<DatabaseProvider>(() => dbRouter.getActiveProvider());
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleDbChange = () => setDbProvider(dbRouter.getActiveProvider());
    window.addEventListener('frotas360-db-provider-changed', handleDbChange);
    return () => window.removeEventListener('frotas360-db-provider-changed', handleDbChange);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  const { alertas, perfis, perfilAtivoId, setPerfilAtivoId, tenantAtual, usuarioAtual, permissoesAtivas } = useStore();

  const tipoConta = tenantAtual?.tipo_conta || 'governo';
  const alertasPendentes = (alertas || []).filter(a => !a?.reconhecido).length;

  const perfilAtual = (perfis || []).find(p => String(p?.id) === String(perfilAtivoId));
  const isUserSuperAdmin = Boolean(
    usuarioAtual?.perfil === 'superadmin' ||
    usuarioAtual?.is_superadmin === 1 ||
    usuarioAtual?.is_superadmin === true ||
    usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com'
  );
  const isSimulandoPerfilComum = isUserSuperAdmin && perfilAtual && !Boolean(perfilAtual.is_superadmin);
  const isSuperAdmin = (isUserSuperAdmin && !isSimulandoPerfilComum) || Boolean(perfilAtual?.is_superadmin);

  interface ItemMenu {
    id: string;
    modulo: ModuloChave;
    label: string;
    icone: React.ReactNode;
    badge?: number;
    particular?: boolean;
    superadminOnly?: boolean;
    destaque?: boolean;
  }

  // Itens de menu adaptáveis ao tipo de cliente e perfil
  const todosItensMenu: ItemMenu[] = [
    {
      id: 'dashboard',
      modulo: 'painel_cco',
      label: tipoConta === 'particular' ? 'Meu Veículo & Mapa' : tipoConta === 'governo' ? 'Painel CCO & Viaturas' : 'Painel CCO & Frota',
      icone: tipoConta === 'particular' ? <Car className="w-5 h-5" /> : <Activity className="w-5 h-5" />,
      particular: true
    },
    {
      id: 'veiculos',
      modulo: 'veiculos',
      label: tipoConta === 'governo' ? 'Viaturas & Patrimônio' : tipoConta === 'particular' ? 'Meu Veículo & Rastreador' : 'Veículos & Frotas',
      icone: <Truck className="w-5 h-5" />,
      particular: true
    },
    {
      id: 'departamentos',
      modulo: 'secretarias',
      label: tipoConta === 'governo' ? 'Secretarias Municipais' : 'Departamentos & Filiais',
      icone: tipoConta === 'governo' ? <Landmark className="w-5 h-5" /> : <Building className="w-5 h-5" />,
      particular: false
    },
    {
      id: 'pessoas',
      modulo: 'motoristas',
      label: 'Motoristas & Usuários',
      icone: <Users className="w-5 h-5" />,
      particular: false
    },
    {
      id: 'tenants',
      modulo: 'tenants',
      label: 'Gestão de Tenants',
      icone: <Building2 className="w-5 h-5" />,
      superadminOnly: true,
      particular: false,
      destaque: true
    },
    {
      id: 'dispositivos',
      modulo: 'dispositivos',
      label: 'Rastreador OBD2 4G',
      icone: <Cpu className="w-5 h-5" />,
      particular: true
    },
    {
      id: 'historico',
      modulo: 'rotas',
      label: 'Histórico de Trajetos',
      icone: <History className="w-5 h-5" />,
      particular: true
    },
    {
      id: 'alertas',
      modulo: 'alertas',
      label: 'Central de Alertas',
      icone: <AlertTriangle className="w-5 h-5" />,
      badge: alertasPendentes,
      particular: true
    },
    {
      id: 'parametrizacao',
      modulo: 'parametrizacao',
      label: 'Parametrização Visual',
      icone: <Palette className="w-5 h-5" />,
      superadminOnly: true,
      particular: false
    },
    {
      id: 'rbac',
      modulo: 'rbac',
      label: 'Matriz RBAC',
      icone: <ShieldCheck className="w-5 h-5" />,
      superadminOnly: true,
      particular: false
    }
  ];

  const podeVerSecretarias = isSuperAdmin || tipoConta === 'governo' || tipoConta === 'empresa';
  const podeVerMotoristas = isSuperAdmin || tipoConta !== 'particular';

  // Filtra menus caso seja conta 'particular' (a menos que seja Superadmin) ou dependa de Superadmin
  const itensMenu = todosItensMenu.filter(item => {
    if (item.superadminOnly) {
      return isSuperAdmin;
    }
    if (isSuperAdmin) {
      return true; // Super Administrador tem acesso irrestrito a todas as ferramentas
    }
    if (item.id === 'departamentos') {
      return podeVerSecretarias;
    }
    if (item.id === 'pessoas') {
      return podeVerMotoristas;
    }
    if (tipoConta === 'particular' && !item.particular) return false;
    return true;
  });

  return (
    <>
      {/* Backdrop Mobile */}
      {isOpenMobile && (
        <div
          onClick={() => setIsOpenMobile(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40 lg:hidden"
        />
      )}

      <aside
        className={`fixed top-0 left-0 bottom-0 z-40 w-72 bg-slate-950/95 border-r border-slate-800/80 flex flex-col transition-transform duration-300 backdrop-blur-xl ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Branding White-Label */}
        <div className="p-5 border-b border-slate-800/80 flex items-center gap-3">
          {parametrizacao.logo_url ? (
            <img
              src={parametrizacao.logo_url}
              alt="Logo"
              className="w-9 h-9 rounded-xl object-cover border border-slate-700 shadow-md"
            />
          ) : (
            <div className="w-9 h-9 rounded-xl bg-brand-primary flex items-center justify-center text-white font-black text-sm shadow-md">
              360
            </div>
          )}
          <div className="overflow-hidden">
            <h2 className="text-base font-bold text-white tracking-tight truncate">
              {tipoConta === 'particular' ? 'Frotas 360 Pessoal' : (parametrizacao.nome_sistema || 'Frotas 360')}
            </h2>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>
                {tipoConta === 'governo' ? 'CCO Governamental' : tipoConta === 'empresa' ? 'Frota Corporativa' : 'Rastreamento Pessoal'}
              </span>
            </div>
          </div>
        </div>

        {/* Perfil RBAC Fixo Informativo (Leitura Estrita da Autenticação) */}
        {(isSuperAdmin || tipoConta !== 'particular') && (
          <div className="p-3 mx-3 mt-3 bg-slate-900/80 rounded-xl border border-slate-800 text-xs space-y-1 select-none">
            <div className="flex items-center justify-between text-slate-400 text-[10px] uppercase font-bold tracking-wider">
              <span>Perfil de Acesso:</span>
              <ShieldCheck className="w-3.5 h-3.5 text-brand-primary" />
            </div>
            <div className="w-full bg-slate-950/80 text-white text-xs font-semibold py-1.5 px-2.5 rounded-lg border border-slate-800 flex items-center justify-between">
              <span className="truncate">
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
          </div>
        )}

        {/* Menu de Navegação Adaptativo */}
        <nav className="flex-1 overflow-y-auto p-3 space-y-1 mt-2">
          {itensMenu.map(item => {
            let podeVer = false;
            if (item.superadminOnly) {
              podeVer = isSuperAdmin;
            } else if (isSuperAdmin) {
              podeVer = true;
            } else if (item.id === 'pessoas') {
              podeVer = checkPermission(permissoesAtivas, 'motoristas', 'pode_ver') || checkPermission(permissoesAtivas, 'usuarios', 'pode_ver');
            } else {
              podeVer = checkPermission(permissoesAtivas, item.modulo, 'pode_ver');
            }
            const isActive = paginaAtiva === item.id;

            if (!podeVer && tipoConta !== 'particular') return null;

            return (
              <button
                id={`nav-${item.id}`}
                key={item.id}
                onClick={() => {
                  setPaginaAtiva(item.id);
                  setIsOpenMobile(false);
                }}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all group cursor-pointer ${
                  isActive
                    ? 'bg-brand-primary text-white shadow-lg shadow-brand-primary/20 font-semibold'
                    : 'text-slate-400 hover:text-white hover:bg-slate-900/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`${
                      isActive ? 'text-white' : item.destaque ? 'text-amber-400' : 'text-slate-400 group-hover:text-brand-primary'
                    }`}
                  >
                    {item.icone}
                  </div>
                  <span>{item.label}</span>
                </div>

                <div className="flex items-center gap-1.5">
                  {item.destaque && (
                    <span className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded shadow-sm ${
                      isActive ? 'bg-amber-400 text-slate-950' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    }`}>
                      SUPER
                    </span>
                  )}

                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`px-2 py-0.5 text-xs font-bold rounded-full ${
                        isActive ? 'bg-white text-red-600' : 'bg-red-500 text-white animate-pulse'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </nav>

        {/* Status Cloudflare D1 & Chave Comutadora no Rodapé */}
        <div className="p-4 border-t border-slate-800/80 bg-slate-950/60 text-xs text-slate-400 space-y-2 relative" ref={dropdownRef}>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-slate-300 font-semibold">
              <Database className="w-3.5 h-3.5 text-sky-400" /> Motor de Dados
            </span>

            {/* Badge Clicável do Motor Atual */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  if (isSuperAdmin) setDropdownOpen(!dropdownOpen);
                }}
                disabled={!isSuperAdmin}
                title={isSuperAdmin ? "Clique para alternar o motor de banco de dados" : "Motor ativo"}
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border flex items-center gap-1 transition-all ${
                  isSuperAdmin ? 'cursor-pointer hover:scale-105 active:scale-95' : 'cursor-default'
                } ${
                  dbProvider === 'd1'
                    ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                    : dbProvider === 'dual'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                }`}
              >
                <span>
                  {dbProvider === 'd1' ? '[DB: D1]' : dbProvider === 'dual' ? '[DB: DUAL]' : '[DB: SUPABASE]'}
                </span>
                {isSuperAdmin && <ChevronDown className="w-2.5 h-2.5 opacity-60" />}
              </button>

              {/* Dropdown Rápido para SuperAdmin */}
              {dropdownOpen && isSuperAdmin && (
                <div className="absolute right-0 bottom-full mb-2 w-48 bg-slate-900 border border-slate-700/80 rounded-xl shadow-2xl p-1 z-50 text-xs animate-fadeIn backdrop-blur-xl">
                  <div className="px-2.5 py-1.5 text-[10px] uppercase font-bold text-slate-400 tracking-wider border-b border-slate-800">
                    Alternar Motor
                  </div>
                  
                  <button
                    type="button"
                    onClick={() => {
                      dbRouter.setProvider('d1');
                      setDbProvider('d1');
                      setDropdownOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between transition-colors cursor-pointer ${
                      dbProvider === 'd1' ? 'bg-sky-500/20 text-sky-300 font-bold' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span>Cloudflare D1</span>
                    {dbProvider === 'd1' && <Check className="w-3.5 h-3.5 text-sky-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      dbRouter.setProvider('dual');
                      setDbProvider('dual');
                      setDropdownOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between transition-colors cursor-pointer ${
                      dbProvider === 'dual' ? 'bg-amber-500/20 text-amber-300 font-bold' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span>Dual-Engine (D1 + SB)</span>
                    {dbProvider === 'dual' && <Check className="w-3.5 h-3.5 text-amber-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      dbRouter.setProvider('supabase');
                      setDbProvider('supabase');
                      setDropdownOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between transition-colors cursor-pointer ${
                      dbProvider === 'supabase' ? 'bg-emerald-500/20 text-emerald-300 font-bold' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span>Supabase PostgreSQL</span>
                    {dbProvider === 'supabase' && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                  </button>
                </div>
              )}
            </div>
          </div>

          <p className="text-[10px] text-slate-500 truncate">
            {tipoConta === 'governo' ? 'Frota Pública Municipal' : tipoConta === 'empresa' ? 'SaaS Multi-Tenant' : 'Dispositivo Seguro 4G'}
          </p>

          <div className="pt-1 border-t border-slate-800 text-[10px] text-emerald-400 font-mono tracking-wider font-semibold text-center">
            {getFullVersionString()}
          </div>
        </div>
      </aside>
    </>
  );
};
