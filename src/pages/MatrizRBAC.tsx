import React, { useState, useEffect } from 'react';
import { 
  ShieldCheck, 
  Plus, 
  Save, 
  Check, 
  AlertCircle, 
  Lock, 
  Eye, 
  FileEdit, 
  Trash2, 
  CheckCircle2,
  Activity,
  Truck,
  Cpu,
  History,
  AlertTriangle,
  Palette,
  Users,
  Landmark,
  UserCheck,
  Building2,
  Radio,
  Power
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { MODULOS_SISTEMA, ModuloChave, PerfilPermissaoModulo } from '../types';
import { supabaseApi } from '../services/supabaseApi';
import { usePermission } from '../hooks/usePermission';

// Mapeamento de ícones por módulo
const iconMap: Record<string, React.ReactNode> = {
  painel_cco: <Activity className="w-5 h-5 text-sky-400" />,
  veiculos: <Truck className="w-5 h-5 text-emerald-400" />,
  secretarias: <Landmark className="w-5 h-5 text-amber-400" />,
  motoristas: <UserCheck className="w-5 h-5 text-cyan-400" />,
  usuarios: <Users className="w-5 h-5 text-blue-400" />,
  tenants: <Building2 className="w-5 h-5 text-amber-400" />,
  dispositivos: <Cpu className="w-5 h-5 text-orange-400" />,
  rotas: <History className="w-5 h-5 text-purple-400" />,
  alertas: <AlertTriangle className="w-5 h-5 text-red-400" />,
  parametrizacao: <Palette className="w-5 h-5 text-pink-400" />,
  rbac: <ShieldCheck className="w-5 h-5 text-indigo-400" />,
  // Compatibilidade legada
  dashboard_cco: <Activity className="w-5 h-5 text-sky-400" />,
  gestao_veiculos: <Truck className="w-5 h-5 text-emerald-400" />,
  dispositivos_obd2: <Cpu className="w-5 h-5 text-orange-400" />,
  historico_rotas: <History className="w-5 h-5 text-purple-400" />,
  central_alertas: <AlertTriangle className="w-5 h-5 text-red-400" />,
  parametrizacao_visual: <Palette className="w-5 h-5 text-pink-400" />,
  matriz_rbac: <ShieldCheck className="w-5 h-5 text-indigo-400" />
};

export const MatrizRBAC: React.FC = () => {
  const { 
    perfis, 
    perfilAtivoId, 
    setPerfilAtivoId, 
    tenantAtivoId, 
    tenantAtual,
    carregarPerfis,
    recarregarPermissoes
  } = useStore();
  const podeCriarPerfil = usePermission('rbac', 'pode_criar');
  const podeEditarPermissao = usePermission('rbac', 'pode_editar');

  const [perfilSelecionado, setPerfilSelecionado] = useState<string | number>(perfilAtivoId);
  const [matrizLocal, setMatrizLocal] = useState<PerfilPermissaoModulo[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [salvandoModal, setSalvandoModal] = useState(false);
  const [mensagemSucesso, setMensagemSucesso] = useState<string | null>(null);
  const [modalNovoPerfilAberto, setModalNovoPerfilAberto] = useState(false);
  const [novoNomePerfil, setNovoNomePerfil] = useState('');
  const [novaDescricaoPerfil, setNovaDescricaoPerfil] = useState('');
  const [erroModal, setErroModal] = useState('');

  // Carrega permissões do perfil selecionado
  useEffect(() => {
    async function carregarPermissoes() {
      if (!perfilSelecionado) return;

      // Busca perfil na lista ou infere pelo ID / nome
      const perfilAtual = perfis.find(p => String(p.id) === String(perfilSelecionado));
      
      // Validação estrita e resiliente de Super Admin
      const isSuperadmin = Boolean(
        String(perfilSelecionado) === 'perfil-super-admin' ||
        String(perfilSelecionado) === 'perfil-master-01' ||
        perfilAtual?.is_superadmin === 1 ||
        perfilAtual?.is_superadmin === true ||
        perfilAtual?.nome_perfil?.toLowerCase().includes('super')
      );

      const tenantIdAlvo = String(perfilAtual?.tenant_id || tenantAtivoId || 'tenant-pmcv');
      const perfilIdAlvo = String(perfilSelecionado);

      // Super Administrador: 100% dos checks verdes garantidos por regra de negócio
      if (isSuperadmin) {
        const matrizSuper: PerfilPermissaoModulo[] = MODULOS_SISTEMA.map(mod => ({
          id: `perm-super-${mod.chave}`,
          tenant_id: tenantIdAlvo,
          perfil_id: perfilIdAlvo,
          modulo_chave: mod.chave,
          modulo_nome: mod.nome,
          pode_ver: true,
          pode_criar: true,
          pode_editar: true,
          pode_excluir: true,
          atualizado_em: new Date().toISOString()
        }));
        setMatrizLocal(matrizSuper);
        return;
      }

      // Consulta no Cloudflare D1 com fallback de tenant caso seja perfil herdado
      let permissoes = await supabaseApi.getPermissoesPorPerfil(perfilIdAlvo, tenantIdAlvo);
      if ((!permissoes || permissoes.length === 0) && tenantIdAlvo !== 'tenant-matriz-global') {
        // Tenta buscar no escopo global caso não haja registros no tenant local
        permissoes = await supabaseApi.getPermissoesPorPerfil(perfilIdAlvo, 'tenant-matriz-global');
      }

      const ALIAS_MAP: Record<string, string[]> = {
        painel_cco: ['painel_cco', 'dashboard_cco'],
        veiculos: ['veiculos', 'gestao_veiculos'],
        secretarias: ['secretarias', 'departamentos'],
        motoristas: ['motoristas'],
        usuarios: ['usuarios'],
        tenants: ['tenants'],
        dispositivos: ['dispositivos', 'dispositivos_obd2'],
        rotas: ['rotas', 'historico_rotas'],
        alertas: ['alertas', 'central_alertas'],
        parametrizacao: ['parametrizacao', 'parametrizacao_visual'],
        rbac: ['rbac', 'matriz_rbac'],
      };

      const matrizCompleta: PerfilPermissaoModulo[] = MODULOS_SISTEMA.map(mod => {
        const aliasKeys = ALIAS_MAP[mod.chave] || [mod.chave];
        const existente = (permissoes || []).find(p => p && aliasKeys.includes(p.modulo_chave));
        if (existente) {
          return {
            id: existente.id,
            tenant_id: tenantIdAlvo,
            perfil_id: perfilIdAlvo,
            modulo_chave: mod.chave,
            modulo_nome: mod.nome,
            pode_ver: Boolean(Number(existente.pode_ver) === 1 || existente.pode_ver === true),
            pode_criar: Boolean(Number(existente.pode_criar) === 1 || existente.pode_criar === true),
            pode_editar: Boolean(Number(existente.pode_editar) === 1 || existente.pode_editar === true),
            pode_excluir: Boolean(Number(existente.pode_excluir) === 1 || existente.pode_excluir === true),
            atualizado_em: existente.atualizado_em
          };
        }
        return {
          tenant_id: tenantIdAlvo,
          perfil_id: perfilIdAlvo,
          modulo_chave: mod.chave,
          modulo_nome: mod.nome,
          pode_ver: false,
          pode_criar: false,
          pode_editar: false,
          pode_excluir: false
        };
      });

      setMatrizLocal(matrizCompleta);
    }

    carregarPermissoes();
  }, [perfilSelecionado, tenantAtivoId, perfis]);

  // Altera um checkbox booleano individual
  const alternarPermissao = (
    moduloChave: ModuloChave,
    campo: 'pode_ver' | 'pode_criar' | 'pode_editar' | 'pode_excluir'
  ) => {
    if (!podeEditarPermissao) return;

    setMatrizLocal(prev =>
      prev.map(item => {
        if (item.modulo_chave === moduloChave) {
          const novoValor = !item[campo];
          // Regra de segurança: se desmarcar 'pode_ver', não pode criar/editar/excluir
          if (campo === 'pode_ver' && !novoValor) {
            return {
              ...item,
              pode_ver: false,
              pode_criar: false,
              pode_editar: false,
              pode_excluir: false
            };
          }
          // Se marcar qualquer ação de escrita, habilita automaticamente 'pode_ver'
          if (campo !== 'pode_ver' && novoValor) {
            return {
              ...item,
              [campo]: true,
              pode_ver: true
            };
          }
          return {
            ...item,
            [campo]: novoValor
          };
        }
        return item;
      })
    );
  };

  // Salva em lote na Cloudflare D1 com os parâmetros EXATOS (tenant_id e perfil_id)
  const salvarMatrizEmLote = async () => {
    try {
      setSalvando(true);
      setMensagemSucesso(null);

      const perfilAtual = perfis.find(p => String(p.id) === String(perfilSelecionado));
      const tenantIdAlvo = String(perfilAtual?.tenant_id || tenantAtivoId || 'tenant-pmcv');
      const perfilIdAlvo = String(perfilSelecionado);

      const matrizComIds: PerfilPermissaoModulo[] = matrizLocal.map(item => ({
        ...item,
        tenant_id: tenantIdAlvo,
        perfil_id: perfilIdAlvo
      }));

      await supabaseApi.salvarPermissoesBatch(matrizComIds, tenantIdAlvo, perfilIdAlvo);
      
      // Se estiver editando o perfil ativo no sistema, recarrega o store para refletir na hora
      if (String(perfilSelecionado) === String(perfilAtivoId)) {
        await setPerfilAtivoId(perfilSelecionado);
      }
      if (recarregarPermissoes) {
        await recarregarPermissoes();
      }

      setMensagemSucesso('Permissões dos 11 módulos salvas com sucesso no Cloudflare D1!');
      setTimeout(() => setMensagemSucesso(null), 4000);
    } catch (err) {
      console.error('Erro ao salvar permissões RBAC:', err);
    } finally {
      setSalvando(false);
    }
  };

  // Criar novo perfil
  const handleCriarPerfil = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroModal('');

    const nomeTrim = novoNomePerfil.trim();
    if (!nomeTrim) {
      setErroModal('Informe o nome do perfil de acesso.');
      return;
    }

    try {
      setSalvandoModal(true);
      const criado = await supabaseApi.criarPerfil(nomeTrim, novaDescricaoPerfil.trim(), tenantAtivoId);
      if (carregarPerfis) {
        await carregarPerfis(tenantAtivoId);
      }
      setPerfilSelecionado(criado.id);
      setModalNovoPerfilAberto(false);
      setNovoNomePerfil('');
      setNovaDescricaoPerfil('');
      setErroModal('');
      setMensagemSucesso(`Perfil "${criado.nome_perfil}" cadastrado com sucesso no Cloudflare D1 com permissões padrão!`);
      setTimeout(() => setMensagemSucesso(null), 5000);
    } catch (err: any) {
      console.error('[MatrizRBAC] Erro ao criar perfil no D1:', err);
      setErroModal(err?.message || 'Erro ao criar perfil no Cloudflare D1. Tente novamente.');
    } finally {
      setSalvandoModal(false);
    }
  };

  // Marcar/Desmarcar tudo para agilidade do gestor
  const aplicarAcaoEmMassa = (marcar: boolean) => {
    if (!podeEditarPermissao) return;
    setMatrizLocal(prev =>
      prev.map(item => ({
        ...item,
        pode_ver: marcar,
        pode_criar: marcar,
        pode_editar: marcar,
        pode_excluir: marcar
      }))
    );
  };

  const perfilAtualObj = perfis.find(p => String(p.id) === String(perfilSelecionado));
  const isSuperadminPerfil = Boolean(
    perfilAtualObj?.is_superadmin === 1 ||
    perfilAtualObj?.is_superadmin === true ||
    perfilAtualObj?.nome_perfil?.toLowerCase().includes('super') ||
    String(perfilSelecionado) === 'perfil-super-admin' ||
    String(perfilSelecionado) === 'perfil-master-01'
  );

  return (
    <div className="space-y-6 pb-12 animate-fadeIn">
      {/* Cabeçalho Executivo */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-brand-primary/10 border border-brand-primary/30 rounded-xl">
              <ShieldCheck className="w-6 h-6 text-brand-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Matriz Granular de Permissões RBAC
              </h1>
              <p className="text-sm text-slate-400">
                Parametrize privilégios funcionais por perfil para controle de acessos em todas as camadas
              </p>
            </div>
          </div>
        </div>

        {/* Dropdown de Perfis e Ações */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-950/80 px-3 py-2 rounded-xl border border-slate-800">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              SELECIONE O PERFIL:
            </span>
            <select
              value={perfilSelecionado}
              onChange={e => setPerfilSelecionado(e.target.value)}
              className="bg-transparent text-sm font-medium text-white focus:outline-none cursor-pointer pr-2"
            >
              {perfis.map(p => (
                <option key={p.id} value={p.id} className="bg-slate-900 text-slate-100">
                  {p.nome_perfil} {Boolean(p.is_superadmin) ? '★ (Superadmin)' : ''}
                </option>
              ))}
            </select>
          </div>

          {podeCriarPerfil && (
            <button
              onClick={() => setModalNovoPerfilAberto(true)}
              className="flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-700 active:scale-95 transition-all rounded-xl border border-slate-700"
            >
              <Plus className="w-4 h-4 text-sky-400" />
              <span>+ Novo Perfil</span>
            </button>
          )}

          <button
            onClick={salvarMatrizEmLote}
            disabled={salvando || !podeEditarPermissao}
            className={`flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white rounded-xl shadow-lg transition-all active:scale-95 ${
              podeEditarPermissao
                ? 'bg-brand-primary hover:bg-brand-primary-hover shadow-brand-primary/20'
                : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
            }`}
          >
            {salvando ? (
              <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>Salvar Permissões do Perfil</span>
          </button>
        </div>
      </div>

      {/* Banner de Feedback / Alertas */}
      {mensagemSucesso && (
        <div className="flex items-center gap-3 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-400 text-sm animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span>{mensagemSucesso}</span>
        </div>
      )}

      {isSuperadminPerfil && (
        <div className="space-y-3">
          <div className="flex items-start gap-3 p-4 bg-sky-500/10 border border-sky-500/30 rounded-xl text-sky-300 text-sm">
            <Lock className="w-5 h-5 flex-shrink-0 mt-0.5 text-sky-400" />
            <div>
              <span className="font-semibold">Perfil Super Administrador do Sistema:</span>
              <p className="text-xs text-sky-200/80 mt-0.5">
                Este perfil possui privilégios totais e bypass garantido em nível de infraestrutura no Cloudflare D1 e frontend. As alterações salvas aqui documentam a matriz corporativa.
              </p>
            </div>
          </div>

          {/* Atalho de Controle do Modo Silencioso para o Super Admin */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-slate-900/80 border border-amber-500/30 rounded-xl">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500/15 border border-amber-500/30 rounded-lg text-amber-400">
                <Radio className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-white">Chave Mestra: Modo Silencioso / Background</span>
                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                    Super Admin
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Isola as rotinas de rastreamento experimental em background. Desligado por padrão para salvaguardar o fluxo operacional validado (RRN8E16 / Mazen Adib Nafi).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                const atual = localStorage.getItem('frotas360_modo_silencioso') === 'true';
                const novo = !atual;
                localStorage.setItem('frotas360_modo_silencioso', String(novo));
                await supabaseApi.salvarParametrizacao({ modo_silencioso_ativo: novo });
                setMensagemSucesso(`Modo silencioso em background ${novo ? 'ATIVADO' : 'DESATIVADO (SEGURO)'} pelo Super Administrador!`);
                setTimeout(() => setMensagemSucesso(null), 4000);
              }}
              className="flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold rounded-xl border transition-all active:scale-95 bg-slate-800 hover:bg-slate-700 text-white border-slate-700"
            >
              <Power className="w-4 h-4 text-amber-400" />
              <span>Alternar Chave de Background</span>
            </button>
          </div>
        </div>
      )}

      {!podeEditarPermissao && (
        <div className="flex items-center gap-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-300 text-xs">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>Seu perfil atual possui apenas permissão de visualização na Matriz RBAC.</span>
        </div>
      )}

      {/* Tabela Executiva da Matriz */}
      <div className="bg-slate-900/60 rounded-2xl border border-slate-800 overflow-hidden shadow-2xl backdrop-blur-md">
        {/* Barra de utilidades da tabela */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 border-b border-slate-800/80 bg-slate-950/40 gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase text-slate-400 tracking-wider">
              Perfil em Edição:
            </span>
            <span className="px-2.5 py-0.5 text-xs font-bold bg-brand-primary/10 border border-brand-primary/30 text-brand-primary rounded-full">
              {perfilAtualObj?.nome_perfil}
            </span>
            <span className="text-xs text-slate-500 hidden sm:inline">
              — {perfilAtualObj?.descricao}
            </span>
          </div>

          {podeEditarPermissao && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => aplicarAcaoEmMassa(true)}
                className="text-xs px-2.5 py-1 text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
              >
                Liberar Todos
              </button>
              <button
                type="button"
                onClick={() => aplicarAcaoEmMassa(false)}
                className="text-xs px-2.5 py-1 text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
              >
                Bloquear Todos
              </button>
            </div>
          )}
        </div>

        {/* Grid Tabular Responsivo */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/70 text-slate-400 text-xs font-bold uppercase tracking-wider">
                <th className="py-4 px-6 w-2/5">MÓDULO / RECURSO FUNCIONAL</th>
                <th className="py-4 px-4 text-center">
                  <div className="flex items-center justify-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-sky-400" />
                    <span>PODE VER</span>
                  </div>
                </th>
                <th className="py-4 px-4 text-center">
                  <div className="flex items-center justify-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-emerald-400" />
                    <span>PODE CRIAR</span>
                  </div>
                </th>
                <th className="py-4 px-4 text-center">
                  <div className="flex items-center justify-center gap-1.5">
                    <FileEdit className="w-3.5 h-3.5 text-amber-400" />
                    <span>PODE EDITAR</span>
                  </div>
                </th>
                <th className="py-4 px-4 text-center">
                  <div className="flex items-center justify-center gap-1.5">
                    <Trash2 className="w-3.5 h-3.5 text-red-400" />
                    <span>PODE EXCLUIR</span>
                  </div>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {MODULOS_SISTEMA.map(modulo => {
                const item = matrizLocal.find(m => m.modulo_chave === modulo.chave) || {
                  pode_ver: false,
                  pode_criar: false,
                  pode_editar: false,
                  pode_excluir: false
                };

                return (
                  <tr
                    key={modulo.chave}
                    className="hover:bg-slate-800/40 transition-colors group"
                  >
                    {/* Descrição do Módulo */}
                    <td className="py-4 px-6">
                      <div className="flex items-center gap-3">
                        <div className="p-2 rounded-lg bg-slate-800 border border-slate-700/60 group-hover:border-slate-600 transition-colors">
                          {iconMap[modulo.chave] || <Activity className="w-5 h-5 text-slate-400" />}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-200">
                              {modulo.nome}
                            </span>
                            {(modulo.chave === 'tenants' || modulo.isSuperAdminOnly) && (
                              <span className="px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded shadow-sm">
                                SUPER
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {modulo.descricao}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Checkbox Pode Ver */}
                    <td className="py-4 px-4 text-center">
                      <label className="inline-flex items-center justify-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(item.pode_ver)}
                          onChange={() => alternarPermissao(modulo.chave, 'pode_ver')}
                          disabled={!podeEditarPermissao}
                          className="sr-only"
                        />
                        <div
                          className={`w-6 h-6 rounded-lg flex items-center justify-center transition-all ${
                            item.pode_ver
                              ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/25 ring-2 ring-emerald-500/20'
                              : 'bg-slate-800 text-transparent border border-slate-700 hover:border-slate-600'
                          } ${!podeEditarPermissao ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                          <Check className="w-4 h-4 stroke-[3]" />
                        </div>
                      </label>
                    </td>

                    {/* Checkbox Pode Criar */}
                    <td className="py-4 px-4 text-center">
                      <label className="inline-flex items-center justify-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(item.pode_criar)}
                          onChange={() => alternarPermissao(modulo.chave, 'pode_criar')}
                          disabled={!podeEditarPermissao}
                          className="sr-only"
                        />
                        <div
                          className={`w-6 h-6 rounded-lg flex items-center justify-center transition-all ${
                            item.pode_criar
                              ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/25 ring-2 ring-emerald-500/20'
                              : 'bg-slate-800 text-transparent border border-slate-700 hover:border-slate-600'
                          } ${!podeEditarPermissao ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                          <Check className="w-4 h-4 stroke-[3]" />
                        </div>
                      </label>
                    </td>

                    {/* Checkbox Pode Editar */}
                    <td className="py-4 px-4 text-center">
                      <label className="inline-flex items-center justify-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(item.pode_editar)}
                          onChange={() => alternarPermissao(modulo.chave, 'pode_editar')}
                          disabled={!podeEditarPermissao}
                          className="sr-only"
                        />
                        <div
                          className={`w-6 h-6 rounded-lg flex items-center justify-center transition-all ${
                            item.pode_editar
                              ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/25 ring-2 ring-emerald-500/20'
                              : 'bg-slate-800 text-transparent border border-slate-700 hover:border-slate-600'
                          } ${!podeEditarPermissao ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                          <Check className="w-4 h-4 stroke-[3]" />
                        </div>
                      </label>
                    </td>

                    {/* Checkbox Pode Excluir */}
                    <td className="py-4 px-4 text-center">
                      <label className="inline-flex items-center justify-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(item.pode_excluir)}
                          onChange={() => alternarPermissao(modulo.chave, 'pode_excluir')}
                          disabled={!podeEditarPermissao}
                          className="sr-only"
                        />
                        <div
                          className={`w-6 h-6 rounded-lg flex items-center justify-center transition-all ${
                            item.pode_excluir
                              ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/25 ring-2 ring-emerald-500/20'
                              : 'bg-slate-800 text-transparent border border-slate-700 hover:border-slate-600'
                          } ${!podeEditarPermissao ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                          <Check className="w-4 h-4 stroke-[3]" />
                        </div>
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Rodapé com Informações Técnicas */}
        <div className="p-4 bg-slate-950/60 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 gap-2">
          <span>
            Estrutura vinculada à tabela SQLite D1: <code className="text-slate-400 font-mono">perfil_permissoes_modulos</code>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            Integridade RBAC Ativa
          </span>
        </div>
      </div>

      {/* Modal Simplificado: + Novo Perfil */}
      {modalNovoPerfilAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl animate-scaleUp">
            <div className="flex items-center justify-between p-5 border-b border-slate-800 bg-slate-950/60">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-brand-primary/10 rounded-xl border border-brand-primary/30 text-brand-primary">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Criar Novo Perfil de Acesso</h3>
                  <p className="text-[11px] text-slate-400">
                    Vínculo: <span className="text-slate-300 font-semibold">{tenantAtual?.nome || 'Tenant Ativo'}</span>
                  </p>
                </div>
              </div>
              <button
                onClick={() => !salvandoModal && setModalNovoPerfilAberto(false)}
                disabled={salvandoModal}
                className="text-slate-400 hover:text-white text-lg p-1 disabled:opacity-50 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCriarPerfil} className="p-5 space-y-4">
              {erroModal && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-xl flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{erroModal}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  Nome do Perfil *
                </label>
                <input
                  type="text"
                  value={novoNomePerfil}
                  onChange={e => setNovoNomePerfil(e.target.value)}
                  disabled={salvandoModal}
                  placeholder="Ex: Fiscal de Posturas e Frota Municipal"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary transition-colors disabled:opacity-50"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  Descrição das Atribuições
                </label>
                <textarea
                  value={novaDescricaoPerfil}
                  onChange={e => setNovaDescricaoPerfil(e.target.value)}
                  disabled={salvandoModal}
                  rows={3}
                  placeholder="Descreva as competências e finalidade operacional deste perfil..."
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary transition-colors resize-none disabled:opacity-50"
                />
              </div>

              <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 text-[11px] text-slate-400 space-y-1">
                <div className="flex items-center gap-1.5 text-sky-400 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Permissões Iniciais Zeradas:</span>
                </div>
                <p>O perfil será criado com acesso inicial bloqueado para permitir a marcação granular dos 7 módulos no grid.</p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalNovoPerfilAberto(false)}
                  disabled={salvandoModal}
                  className="px-4 py-2 text-sm font-medium text-slate-400 hover:text-white rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvandoModal}
                  className="flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-brand-primary hover:bg-brand-primary-hover active:scale-95 rounded-xl shadow-lg shadow-brand-primary/20 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {salvandoModal ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Gravando no D1...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Salvar Perfil</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
