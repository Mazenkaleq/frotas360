import { ModuloChave, AcaoPermissao } from '../types';
import { useStore, checkPermission } from '../store/useStore';

/**
 * Hook utilitário para controle de visibilidade e desabilitação de ações conforme a Matriz RBAC
 * @param modulo Chave do módulo (ex: 'gestao_veiculos', 'matriz_rbac', 'dashboard_cco')
 * @param acao Ação requerida: 'pode_ver' | 'pode_criar' | 'pode_editar' | 'pode_excluir'
 */
export function usePermission(modulo: ModuloChave, acao: AcaoPermissao = 'pode_ver'): boolean {
  const permissoesAtivas = useStore(state => state.permissoesAtivas);
  const usuarioAtual = useStore(state => state.usuarioAtual);
  const perfis = useStore(state => state.perfis);
  const perfilAtivoId = useStore(state => state.perfilAtivoId);

  const perfilAtivo = (perfis || []).find(p => String(p?.id) === String(perfilAtivoId));

  const isSuper = Boolean(
    usuarioAtual?.perfil === 'superadmin' ||
    usuarioAtual?.is_superadmin === 1 ||
    usuarioAtual?.is_superadmin === true ||
    usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com' ||
    perfilAtivo?.is_superadmin === 1 ||
    perfilAtivo?.is_superadmin === true ||
    perfilAtivo?.nome_perfil?.toLowerCase().includes('super')
  );

  // Bypass nativo e imutável para o Perfil Super Administrador
  if (isSuper) {
    return true;
  }

  return checkPermission(permissoesAtivas, modulo, acao);
}

/**
 * Retorna todas as 4 permissões do módulo para o perfil ativo
 */
export function useModulePermissions(modulo: ModuloChave) {
  const permissoesAtivas = useStore(state => state.permissoesAtivas);
  const usuarioAtual = useStore(state => state.usuarioAtual);
  const perfis = useStore(state => state.perfis);
  const perfilAtivoId = useStore(state => state.perfilAtivoId);

  const perfilAtivo = (perfis || []).find(p => String(p?.id) === String(perfilAtivoId));

  const isSuper = Boolean(
    usuarioAtual?.perfil === 'superadmin' ||
    usuarioAtual?.is_superadmin === 1 ||
    usuarioAtual?.is_superadmin === true ||
    usuarioAtual?.email?.toLowerCase() === 'mazenkaleq@gmail.com' ||
    perfilAtivo?.is_superadmin === 1 ||
    perfilAtivo?.is_superadmin === true ||
    perfilAtivo?.nome_perfil?.toLowerCase().includes('super')
  );

  if (isSuper) {
    return {
      pode_ver: true,
      pode_criar: true,
      pode_editar: true,
      pode_excluir: true
    };
  }

  return {
    pode_ver: checkPermission(permissoesAtivas, modulo, 'pode_ver'),
    pode_criar: checkPermission(permissoesAtivas, modulo, 'pode_criar'),
    pode_editar: checkPermission(permissoesAtivas, modulo, 'pode_editar'),
    pode_excluir: checkPermission(permissoesAtivas, modulo, 'pode_excluir')
  };
}
