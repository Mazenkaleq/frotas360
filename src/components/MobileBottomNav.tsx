import React from 'react';
import { 
  Activity, 
  Truck, 
  AlertTriangle, 
  ShieldCheck, 
  Palette 
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { usePermission } from '../hooks/usePermission';

interface MobileBottomNavProps {
  paginaAtiva: string;
  setPaginaAtiva: (pagina: string) => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ paginaAtiva, setPaginaAtiva }) => {
  const { alertas, usuarioAtual } = useStore();
  const alertasPendentes = alertas.filter(a => !a.reconhecido).length;

  const isSuperAdmin = Boolean(
    usuarioAtual?.perfil === 'superadmin' ||
    usuarioAtual?.is_superadmin === 1 ||
    usuarioAtual?.is_superadmin === true ||
    usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com'
  );

  const podeVerCCO = usePermission('painel_cco', 'pode_ver');
  const podeVerVeiculos = usePermission('veiculos', 'pode_ver');
  const podeVerAlertas = usePermission('alertas', 'pode_ver');
  const podeVerRBAC = isSuperAdmin && usePermission('rbac', 'pode_ver');
  const podeVerVisual = isSuperAdmin && usePermission('parametrizacao', 'pode_ver');

  const itens = [
    { id: 'dashboard', label: 'CCO Mapa', icone: <Activity className="w-5 h-5" />, visivel: podeVerCCO },
    { id: 'veiculos', label: 'Veículos', icone: <Truck className="w-5 h-5" />, visivel: podeVerVeiculos },
    { id: 'alertas', label: 'Alertas', icone: <AlertTriangle className="w-5 h-5" />, badge: alertasPendentes, visivel: podeVerAlertas },
    { id: 'rbac', label: 'RBAC', icone: <ShieldCheck className="w-5 h-5" />, visivel: podeVerRBAC },
    { id: 'parametrizacao', label: 'Tema', icone: <Palette className="w-5 h-5" />, visivel: podeVerVisual }
  ].filter(i => i.visivel);

  return (
    <nav className="fixed bottom-0 inset-x-0 z-30 bg-slate-950/95 border-t border-slate-800/80 backdrop-blur-xl flex items-center justify-around py-2 px-2 lg:hidden">
      {itens.map(item => {
        const ativo = paginaAtiva === item.id;
        return (
          <button
            key={item.id}
            onClick={() => setPaginaAtiva(item.id)}
            className={`flex flex-col items-center justify-center py-1 px-3 rounded-xl transition-all relative ${
              ativo ? 'text-brand-primary' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <div className="relative">
              {item.icone}
              {item.badge !== undefined && item.badge > 0 && (
                <span className="absolute -top-1 -right-2 w-4 h-4 bg-red-500 text-white rounded-full text-[9px] font-black flex items-center justify-center animate-pulse">
                  {item.badge}
                </span>
              )}
            </div>
            <span className={`text-[10px] mt-1 font-medium ${ativo ? 'font-bold' : ''}`}>
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
};
