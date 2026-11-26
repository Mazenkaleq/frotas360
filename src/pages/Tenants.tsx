import React, { useState, useEffect } from 'react';
import { 
  Building2, 
  Plus, 
  Landmark, 
  User, 
  CheckCircle2, 
  AlertCircle, 
  X, 
  ArrowRight,
  RefreshCw,
  Database,
  Mail,
  Phone,
  Edit2,
  Trash2,
  ShieldAlert,
  HelpCircle
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { supabaseApi } from '../services/supabaseApi';
import { supabase, isSupabaseConfigured } from '../services/supabaseClient';
import { Tenant, TipoContaTenant } from '../types';
import { EditarTenantModal } from '../components/EditarTenantModal';

export const Tenants: React.FC = () => {
  const { tenantAtual, trocarTenant, recarregarTenants, excluirTenant } = useStore();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [modalAberto, setModalAberto] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erroCarregamento, setErroCarregamento] = useState<string | null>(null);

  // Estados de Edição
  const [tenantParaEditar, setTenantParaEditar] = useState<Tenant | null>(null);
  const [modalEditarAberto, setModalEditarAberto] = useState(false);

  // Estados de Exclusão
  const [tenantParaExcluir, setTenantParaExcluir] = useState<Tenant | null>(null);
  const [modalExcluirAberto, setModalExcluirAberto] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [erroExclusao, setErroExclusao] = useState<string | null>(null);

  // Toasts
  const [toastSucesso, setToastSucesso] = useState<string | null>(null);
  const [toastErro, setToastErro] = useState<string | null>(null);

  // Form State para Novo Tenant
  const [razaoSocial, setRazaoSocial] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');
  const [cnpjCpf, setCnpjCpf] = useState('');
  const [emailContato, setEmailContato] = useState('');
  const [telefone, setTelefone] = useState('');
  const [tipoConta, setTipoConta] = useState<TipoContaTenant>('governo');
  const [limiteVeiculos, setLimiteVeiculos] = useState<number>(30);
  const [tempoMinParadaMin, setTempoMinParadaMin] = useState<number>(3);
  const [raioParadaMetros, setRaioParadaMetros] = useState<number>(25);
  const [velocidadeParadoKmh, setVelocidadeParadoKmh] = useState<number>(2.0);
  const [tooltipAtivo, setTooltipAtivo] = useState<string | null>(null);
  const [gestorNome, setGestorNome] = useState('');
  const [gestorEmail, setGestorEmail] = useState('');
  const [gestorCargo, setGestorCargo] = useState('Secretário Municipal de Frotas');

  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  const carregarTenants = async () => {
    try {
      setCarregando(true);
      setErroCarregamento(null);
      console.log('[Tenants] Buscando tenants no Supabase...');

      if (isSupabaseConfigured && supabase) {
        // Seleção segura tolerante a variações de schema ('*' traz apenas as colunas que realmente existem)
        const { data, error } = await supabase
          .from('tenants')
          .select('*');

        if (error) {
          throw error;
        }

        if (data) {
          // Ordena em memória por criado_em (ou nome) para evitar erro caso a coluna criada_em varie
          const dadosOrdenados = [...data].sort((a: any, b: any) => {
            const dataA = a.criado_em || a.created_at || '';
            const dataB = b.criado_em || b.created_at || '';
            return dataA.localeCompare(dataB);
          });

          const lista: Tenant[] = dadosOrdenados.map((row: any) => {
            const nomeFinal = row.nome_fantasia || row.nome_oficial || row.razao_social || row.nome || 'Tenant Sem Nome';
            const razaoFinal = row.nome_oficial || row.razao_social || row.nome_fantasia || row.nome || '';
            const cnpjFinal = row.cnpj_cpf || row.cnpj || '';
            const statusFinal = row.status_conta || row.status || (row.ativo === false ? 'inativo' : 'ativo');
            const telFinal = row.telefone_contato || row.telefone || '';
            const tipoContaFinal = (row.tipo_conta as TipoContaTenant) || 'governo';

            return {
              id: row.id,
              nome: nomeFinal,
              razao_social: razaoFinal,
              nome_fantasia: nomeFinal,
              cnpj: cnpjFinal,
              cnpj_cpf: cnpjFinal,
              email_contato: row.email_contato || '',
              telefone: telFinal,
              plano: tipoContaFinal === 'governo' ? 'Governo CCO' : tipoContaFinal === 'empresa' ? 'Corporativo' : 'Individual',
              slug: String(nomeFinal).toLowerCase().replace(/[^a-z0-9]/g, '-'),
              tipo_conta: tipoContaFinal,
              limite_veiculos: Number(row.limite_veiculos) || 20,
              tempo_min_parada_min: Number(row.tempo_min_parada ?? row.tempo_min_parada_min) || 3,
              raio_parada_metros: Number(row.raio_parada ?? row.raio_parada_metros) || 25,
              velocidade_parado_kmh: Number(row.vel_corte ?? row.velocidade_parado_kmh) || 2.0,
              status: (statusFinal as any) || 'ativo',
              criado_em: row.criado_em || row.created_at || new Date().toISOString()
            };
          });
          setTenants(lista);
          return;
        }
      }

      // Fallback API
      const lista = await supabaseApi.fetchTenants();
      setTenants(lista);
    } catch (err: any) {
      console.error('[Tenants] Erro ao carregar tenants do Supabase:', err);
      const msg = err?.message || 'Falha ao buscar tenants no Supabase';
      setErroCarregamento(msg);
      setTenants([]);
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => {
    carregarTenants();
  }, []);

  const handleSalvarTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setSucesso(null);
    setToastErro(null);

    const nomePrincipal = (nomeFantasia || razaoSocial).trim();
    const documento = cnpjCpf.trim();

    if (!nomePrincipal || !documento) {
      setErro('Informe ao menos a Razão Social ou Nome Fantasia, além do CNPJ/CPF.');
      return;
    }

    try {
      setSalvando(true);
      const novo = await supabaseApi.criarTenant({
        nome: nomePrincipal,
        razao_social: (razaoSocial || nomePrincipal).trim(),
        nome_fantasia: (nomeFantasia || nomePrincipal).trim(),
        cnpj_cpf: documento,
        email_contato: emailContato.trim() || gestorEmail.trim() || `contato@${nomePrincipal.toLowerCase().replace(/[^a-z0-9]/g, '')}.com.br`,
        telefone: telefone.trim() || '(11) 3244-0000',
        plano: tipoConta === 'governo' ? 'Governo CCO' : tipoConta === 'empresa' ? 'Corporativo' : 'Individual',
        tipo_conta: tipoConta,
        limite_veiculos: Number(limiteVeiculos) || 20,
        tempo_min_parada_min: Number(tempoMinParadaMin) || 3,
        raio_parada_metros: Number(raioParadaMetros) || 25,
        velocidade_parado_kmh: Number(velocidadeParadoKmh) || 2.0,
        usuario_gestor: gestorNome.trim() ? {
          nome: gestorNome.trim(),
          email: gestorEmail.trim(),
          cargo: gestorCargo.trim()
        } : undefined
      });

      // Recarrega diretamente do Supabase
      await carregarTenants();
      await recarregarTenants();
      setSucesso(`Cliente SaaS "${novo.nome_fantasia || novo.razao_social}" inserido com sucesso no Supabase!`);

      // Limpa form
      setRazaoSocial('');
      setNomeFantasia('');
      setCnpjCpf('');
      setEmailContato('');
      setTelefone('');
      setTempoMinParadaMin(3);
      setRaioParadaMetros(25);
      setVelocidadeParadoKmh(2.0);
      setGestorNome('');
      setGestorEmail('');

      setTimeout(() => {
        setModalAberto(false);
        setSucesso(null);
      }, 1500);
    } catch (err: any) {
      console.error('[Tenants] Erro ao cadastrar tenant no Supabase:', err);
      const mensagemErro = err?.message || 'Falha ao registrar novo tenant no Supabase.';
      setErro(mensagemErro);
      setToastErro(mensagemErro);
    } finally {
      setSalvando(false);
    }
  };

  const handleAbrirEditar = (t: Tenant) => {
    setTenantParaEditar(t);
    setModalEditarAberto(true);
  };

  const handleAbrirExcluir = (t: Tenant) => {
    setTenantParaExcluir(t);
    setErroExclusao(null);
    setModalExcluirAberto(true);
  };

  const handleConfirmarExcluir = async () => {
    if (!tenantParaExcluir) return;

    if (String(tenantParaExcluir.id) === 'tenant-matriz-global' || String(tenantParaExcluir.id) === 'tenant-master') {
      setErroExclusao('Operação bloqueada: não é permitido excluir o tenant matriz do Super Administrador.');
      return;
    }

    try {
      setExcluindo(true);
      setErroExclusao(null);
      await excluirTenant(tenantParaExcluir.id);
      setTenants(prev => prev.filter(t => String(t.id) !== String(tenantParaExcluir.id)));
      setToastSucesso(`Tenant "${tenantParaExcluir.nome_fantasia || tenantParaExcluir.razao_social}" excluído com sucesso do Supabase!`);
      setModalExcluirAberto(false);
      setTenantParaExcluir(null);
    } catch (err: any) {
      console.error('[Tenants] Erro ao excluir tenant:', err);
      setErroExclusao(err?.message || 'Falha ao excluir tenant no Supabase.');
    } finally {
      setExcluindo(false);
    }
  };

  return (
    <div className="space-y-6 pb-12 animate-fadeIn max-w-7xl mx-auto">
      {/* Toast Flutuante de Sucesso */}
      {toastSucesso && (
        <div className="fixed top-5 right-5 z-50 max-w-lg p-4 bg-slate-900 border border-emerald-500/60 rounded-2xl shadow-2xl shadow-emerald-950/50 flex items-start gap-3 animate-slideDown">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 space-y-1">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">Supabase Sincronizado</h4>
            <p className="text-xs text-emerald-300 font-medium">{toastSucesso}</p>
          </div>
          <button 
            onClick={() => setToastSucesso(null)} 
            className="text-slate-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Toast Flutuante de Erro */}
      {toastErro && (
        <div className="fixed top-5 right-5 z-50 max-w-lg p-4 bg-slate-900 border border-rose-500/60 rounded-2xl shadow-2xl shadow-rose-950/50 flex items-start gap-3 animate-slideDown">
          <AlertCircle className="w-5 h-5 text-rose-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 space-y-1">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">Falha na Operação</h4>
            <p className="text-[11px] text-rose-300 font-mono break-all">{toastErro}</p>
            <span className="text-[10px] text-slate-400 block">
              Operação abortada: verifique sua conexão com o Supabase.
            </span>
          </div>
          <button 
            onClick={() => setToastErro(null)} 
            className="text-slate-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-indigo-500/10 border border-indigo-500/30 rounded-xl">
            <Building2 className="w-6 h-6 text-indigo-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Gestão de Tenants & Clientes SaaS
              </h1>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/30 uppercase">
                Acesso Superadmin
              </span>
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 flex items-center gap-1 font-mono">
                <Database className="w-3 h-3" />
                [SUPABASE NATIVO EXCLUSIVO]
              </span>
            </div>
            <p className="text-sm text-slate-400">
              Cadastre e gerencie prefeituras, frotas corporativas e particulares com persistência direta no Supabase
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={carregarTenants}
            disabled={carregando}
            className="flex items-center gap-1.5 px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl border border-slate-700 transition-all cursor-pointer disabled:opacity-50"
            title="Recarregar do Supabase"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`} />
            <span>Atualizar Tenants</span>
          </button>

          <button
            onClick={() => {
              setErro(null);
              setSucesso(null);
              setModalAberto(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg shadow-brand-primary/25 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ Cadastrar Novo Tenant</span>
          </button>
        </div>
      </div>

      {/* Banner de Erro de Conexão com o Supabase */}
      {erroCarregamento && (
        <div className="p-4 bg-rose-500/10 border border-rose-500/30 rounded-2xl text-rose-300 text-xs flex items-start gap-3 animate-fadeIn">
          <AlertCircle className="w-5 h-5 flex-shrink-0 text-rose-400 mt-0.5" />
          <div className="flex-1 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-rose-200 uppercase tracking-wide">
                Erro ao Carregar Tenants do Supabase
              </span>
              <button 
                onClick={carregarTenants}
                className="px-2.5 py-1 bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 rounded-lg text-[11px] font-bold transition-all cursor-pointer"
              >
                Tentar Novamente
              </button>
            </div>
            <p className="font-mono text-[11px] text-rose-300/90 break-all">
              {erroCarregamento}
            </p>
            <p className="text-[11px] text-slate-400">
              O sistema consultou a tabela <code className="text-emerald-300 font-mono">tenants</code> via cliente Supabase Nativo.
            </p>
          </div>
        </div>
      )}

      {/* Alerta de Sucesso */}
      {sucesso && (
        <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-emerald-400 text-xs flex items-center gap-2.5 animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span>{sucesso}</span>
        </div>
      )}

      {/* Estado de Carregamento */}
      {carregando && (
        <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800">
          <RefreshCw className="w-8 h-8 text-brand-primary animate-spin mx-auto mb-3" />
          <h3 className="text-sm font-bold text-white">Consultando Supabase Nativo</h3>
          <p className="text-xs text-slate-400 mt-1 font-mono">
            supabase.from('tenants').select('*');
          </p>
        </div>
      )}

      {/* Estado Vazio (Sem Tenants do Supabase e sem carregando) */}
      {!carregando && !erroCarregamento && tenants.length === 0 && (
        <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-dashed border-slate-800">
          <Database className="w-10 h-10 text-slate-600 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-white">Nenhum Tenant Encontrado no Supabase</h3>
          <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
            A tabela de tenants está vazia no banco. Clique em "+ Cadastrar Novo Tenant" para realizar o primeiro cadastro.
          </p>
          <button
            onClick={() => setModalAberto(true)}
            className="mt-4 px-4 py-2 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl transition-all cursor-pointer inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>Cadastrar Primeiro Tenant</span>
          </button>
        </div>
      )}

      {/* Grid de Tenants Carregados do Supabase */}
      {!carregando && tenants.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {tenants.map(t => {
            const isAtivo = String(t.id) === String(tenantAtual?.id);
            const icon = t.tipo_conta === 'governo'
              ? <Landmark className="w-5 h-5 text-sky-400" />
              : t.tipo_conta === 'particular'
              ? <User className="w-5 h-5 text-emerald-400" />
              : <Building2 className="w-5 h-5 text-amber-400" />;

            const badgeColor = t.tipo_conta === 'governo'
              ? 'bg-sky-500/10 text-sky-400 border-sky-500/30'
              : t.tipo_conta === 'particular'
              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
              : 'bg-amber-500/10 text-amber-400 border-amber-500/30';

            return (
              <div
                key={t.id}
                className={`p-5 rounded-2xl border transition-all space-y-4 ${
                  isAtivo
                    ? 'bg-slate-900/90 border-brand-primary shadow-xl shadow-brand-primary/10'
                    : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 bg-slate-800 rounded-xl border border-slate-700 flex-shrink-0">
                      {icon}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-bold text-white text-sm leading-tight truncate">
                        {t.nome_fantasia || t.razao_social || t.nome}
                      </h3>
                      {t.razao_social && t.razao_social !== (t.nome_fantasia || t.nome) && (
                        <span className="text-[11px] text-slate-400 block truncate max-w-[200px]">
                          {t.razao_social}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500 font-mono block">
                        CNPJ/CPF: {t.cnpj_cpf || t.cnpj || 'Não informado'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase ${badgeColor}`}>
                      {t.tipo_conta}
                    </span>
                    <button
                      onClick={() => handleAbrirEditar(t)}
                      className="p-1.5 text-slate-400 hover:text-amber-300 hover:bg-amber-500/10 rounded-lg transition-colors cursor-pointer"
                      title="Editar Tenant"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleAbrirExcluir(t)}
                      className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
                      title="Excluir Tenant"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="p-3 bg-slate-950 rounded-xl border border-slate-800/80 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Limite Contratado:</span>
                    <span className="font-mono font-bold text-white">
                      {t.limite_veiculos || 20} veículos
                    </span>
                  </div>
                  {t.plano && (
                    <div className="flex items-center justify-between border-t border-slate-900 pt-1.5">
                      <span className="text-slate-400">Plano:</span>
                      <span className="font-semibold text-slate-300 uppercase">{t.plano}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between border-t border-slate-900 pt-1.5">
                    <span className="text-slate-400">Status da Conta:</span>
                    <span className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border uppercase ${
                      t.status === 'ativo' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' :
                      t.status === 'suspenso' ? 'bg-amber-500/10 text-amber-400 border-amber-500/30' :
                      'bg-rose-500/10 text-rose-400 border-rose-500/30'
                    }`}>
                      {t.status || 'ativo'}
                    </span>
                  </div>
                  {t.email_contato && (
                    <div className="flex items-center gap-1.5 text-slate-400 text-[11px] truncate pt-1 border-t border-slate-900">
                      <Mail className="w-3 h-3 text-slate-500 flex-shrink-0" />
                      <span className="truncate">{t.email_contato}</span>
                    </div>
                  )}
                  {t.telefone && (
                    <div className="flex items-center gap-1.5 text-slate-400 text-[11px] truncate">
                      <Phone className="w-3 h-3 text-slate-500 flex-shrink-0" />
                      <span>{t.telefone}</span>
                    </div>
                  )}
                </div>

                <div className="pt-2 flex items-center justify-between border-t border-slate-800 gap-2">
                  <span className="text-[11px] text-slate-500 truncate">
                    {isAtivo ? '🟢 Em Operação' : 'Pronto para uso'}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleAbrirEditar(t)}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold rounded-xl border border-slate-700 transition-all cursor-pointer flex items-center gap-1"
                      title="Editar parâmetros do tenant"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-amber-400" />
                      <span>Editar</span>
                    </button>

                    <button
                      onClick={() => handleAbrirExcluir(t)}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 text-xs font-semibold rounded-xl border border-slate-700 hover:border-rose-500/30 transition-all cursor-pointer flex items-center gap-1"
                      title="Excluir tenant do Supabase"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                      <span>Excluir</span>
                    </button>

                    <button
                      onClick={() => trocarTenant(t.id)}
                      className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                        isAtivo
                          ? 'bg-slate-800 text-brand-primary border border-brand-primary/40'
                          : 'bg-brand-primary hover:bg-brand-primary-hover text-white shadow-md'
                      }`}
                    >
                      <span>{isAtivo ? 'Selecionado' : 'Acessar'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal de Cadastro de Novo Tenant com Persistência Obrigatória no Supabase */}
      {modalAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-xl shadow-2xl my-6 animate-scaleUp">
            <div className="flex items-center justify-between p-6 border-b border-slate-800 bg-slate-950/80">
              <div className="flex items-center gap-2.5">
                <Building2 className="w-5 h-5 text-brand-primary" />
                <div>
                  <h3 className="text-base font-bold text-white">Cadastrar Novo Cliente / Tenant SaaS</h3>
                  <span className="text-[11px] text-emerald-400 font-mono">Persistência direta no Supabase</span>
                </div>
              </div>
              <button
                onClick={() => setModalAberto(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Alerta de Erro retornado do Supabase */}
            {erro && (
              <div className="mx-6 mt-4 p-3.5 bg-rose-500/15 border border-rose-500/40 rounded-xl text-rose-300 text-xs flex items-start gap-2.5 animate-fadeIn">
                <AlertCircle className="w-5 h-5 text-rose-400 flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="font-bold text-white block uppercase tracking-wide">
                    Erro Supabase:
                  </span>
                  <span className="font-mono text-[11px] text-rose-200 block break-all">{erro}</span>
                  <span className="text-[10px] text-slate-400 block">
                    Verifique os campos obrigatórios e a conectividade com o banco de dados.
                  </span>
                </div>
              </div>
            )}

            <form onSubmit={handleSalvarTenant} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    Razão Social *
                  </label>
                  <input
                    type="text"
                    required
                    value={razaoSocial}
                    onChange={e => setRazaoSocial(e.target.value)}
                    placeholder="Ex: Município de Campinas"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    Nome Fantasia
                  </label>
                  <input
                    type="text"
                    value={nomeFantasia}
                    onChange={e => setNomeFantasia(e.target.value)}
                    placeholder="Ex: Prefeitura de Campinas"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    CNPJ ou CPF *
                  </label>
                  <input
                    type="text"
                    required
                    value={cnpjCpf}
                    onChange={e => setCnpjCpf(e.target.value)}
                    placeholder="Ex: 12.345.678/0001-90"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    Tipo de Conta / Perfil *
                  </label>
                  <select
                    value={tipoConta}
                    onChange={e => setTipoConta(e.target.value as TipoContaTenant)}
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary cursor-pointer"
                  >
                    <option value="governo">Governo / Prefeitura Municipal</option>
                    <option value="empresa">Empresa Privada / Frota Corporativa</option>
                    <option value="particular">Pessoa Física / Rastreamento Particular</option>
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
                    placeholder="contato@prefeitura.gov.br"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    Telefone
                  </label>
                  <input
                    type="text"
                    value={telefone}
                    onChange={e => setTelefone(e.target.value)}
                    placeholder="(19) 3734-0000"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                  Limite Máximo de Veículos Contratados
                </label>
                <input
                  type="number"
                  value={limiteVeiculos}
                  onChange={e => setLimiteVeiculos(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                />
              </div>

              {/* Critérios de Auditoria de Paradas & Ociosidade */}
              <div className="pt-3 border-t border-slate-800 space-y-3 overflow-visible">
                <span className="text-xs font-bold text-amber-400 uppercase tracking-wider block">
                  Critérios de Auditoria de Paradas &amp; Ociosidade
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 overflow-visible">
                  {/* Tempo Mín. Parada */}
                  <div className="relative">
                    <div className="flex items-center gap-1.5 mb-1">
                      <label className="text-[11px] font-semibold text-slate-300 uppercase">
                        Tempo Mín. Parada (min)
                      </label>
                      <div
                        className="relative inline-flex items-center"
                        onMouseEnter={() => setTooltipAtivo('tempo')}
                        onMouseLeave={() => setTooltipAtivo(null)}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTooltipAtivo(prev => prev === 'tempo' ? null : 'tempo');
                          }}
                          className="text-slate-400 hover:text-cyan-400 cursor-pointer transition-colors p-0.5 focus:outline-none"
                          title="Ajuda sobre Tempo Mín. Parada"
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                        </button>
                        {tooltipAtivo === 'tempo' && (
                          <div className="absolute left-0 bottom-full mb-2 z-50 w-64 p-3 bg-slate-900/95 border border-slate-700 rounded-lg shadow-2xl backdrop-blur-md text-left animate-fadeIn pointer-events-auto">
                            <div className="text-[11px] font-bold text-cyan-400 uppercase tracking-wide mb-1 flex items-center gap-1">
                              <span>Filtro de Relevância</span>
                            </div>
                            <p className="text-[11px] text-slate-200 leading-relaxed font-normal normal-case">
                              Tempo mínimo contínuo que o veículo deve permanecer parado para registrar um marcador oficial de parada (ex: 3 minutos). Paradas rápidas em semáforos ou faixas de pedestres são desconsideradas.
                            </p>
                            <div className="absolute top-full left-3 w-2 h-2 bg-slate-900/95 border-r border-b border-slate-700 transform rotate-45 -mt-1" />
                          </div>
                        )}
                      </div>
                    </div>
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

                  {/* Raio da Parada */}
                  <div className="relative">
                    <div className="flex items-center gap-1.5 mb-1">
                      <label className="text-[11px] font-semibold text-slate-300 uppercase">
                        Raio da Parada (metros)
                      </label>
                      <div
                        className="relative inline-flex items-center"
                        onMouseEnter={() => setTooltipAtivo('raio')}
                        onMouseLeave={() => setTooltipAtivo(null)}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTooltipAtivo(prev => prev === 'raio' ? null : 'raio');
                          }}
                          className="text-slate-400 hover:text-cyan-400 cursor-pointer transition-colors p-0.5 focus:outline-none"
                          title="Ajuda sobre Raio da Parada"
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                        </button>
                        {tooltipAtivo === 'raio' && (
                          <div className="absolute right-0 bottom-full mb-2 z-50 w-64 p-3 bg-slate-900/95 border border-slate-700 rounded-lg shadow-2xl backdrop-blur-md text-left animate-fadeIn pointer-events-auto">
                            <div className="text-[11px] font-bold text-cyan-400 uppercase tracking-wide mb-1 flex items-center gap-1">
                              <span>Cerca de Tolerância GPS</span>
                            </div>
                            <p className="text-[11px] text-slate-200 leading-relaxed font-normal normal-case">
                              Raio máximo de oscilação do GPS (ex: 25 metros). Garante que pequenas flutuações de satélite enquanto o carro estiver estacionado no mesmo local sejam consolidadas na mesma parada.
                            </p>
                            <div className="absolute top-full right-3 w-2 h-2 bg-slate-900/95 border-r border-b border-slate-700 transform rotate-45 -mt-1" />
                          </div>
                        )}
                      </div>
                    </div>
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

                  {/* Vel. de Corte */}
                  <div className="relative">
                    <div className="flex items-center gap-1.5 mb-1">
                      <label className="text-[11px] font-semibold text-slate-300 uppercase">
                        Vel. de Corte (km/h)
                      </label>
                      <div
                        className="relative inline-flex items-center"
                        onMouseEnter={() => setTooltipAtivo('vel')}
                        onMouseLeave={() => setTooltipAtivo(null)}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTooltipAtivo(prev => prev === 'vel' ? null : 'vel');
                          }}
                          className="text-slate-400 hover:text-cyan-400 cursor-pointer transition-colors p-0.5 focus:outline-none"
                          title="Ajuda sobre Vel. de Corte"
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                        </button>
                        {tooltipAtivo === 'vel' && (
                          <div className="absolute right-0 bottom-full mb-2 z-50 w-64 p-3 bg-slate-900/95 border border-slate-700 rounded-lg shadow-2xl backdrop-blur-md text-left animate-fadeIn pointer-events-auto">
                            <div className="text-[11px] font-bold text-cyan-400 uppercase tracking-wide mb-1 flex items-center gap-1">
                              <span>Gatilho de Carro Parado</span>
                            </div>
                            <p className="text-[11px] text-slate-200 leading-relaxed font-normal normal-case">
                              Velocidade limite para considerar o veículo estático (ex: 2.0 km/h). Evita que leituras residuais de satélite (0.4 a 1.2 km/h com o carro parado) sejam computadas como trânsito.
                            </p>
                            <div className="absolute top-full right-3 w-2 h-2 bg-slate-900/95 border-r border-b border-slate-700 transform rotate-45 -mt-1" />
                          </div>
                        )}
                      </div>
                    </div>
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

              {/* Utilizador Gestor Inicial */}
              <div className="pt-3 border-t border-slate-800 space-y-3">
                <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">
                  Utilizador Gestor Inicial (Acesso Administrativo Opcional)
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
                      placeholder="Ex: Dr. Fernando Costa"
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
                  onClick={() => setModalAberto(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="px-5 py-2 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg transition-all cursor-pointer flex items-center gap-2"
                >
                  {salvando && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{salvando ? 'Salvando no Supabase...' : 'Criar Tenant no Supabase'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Edição de Tenant com Persistência no Supabase */}
      <EditarTenantModal
        isOpen={modalEditarAberto}
        tenant={tenantParaEditar}
        onClose={() => {
          setModalEditarAberto(false);
          setTenantParaEditar(null);
        }}
        onSuccess={atualizado => {
          setTenants(prev => prev.map(t => String(t.id) === String(atualizado.id) ? atualizado : t));
          setToastSucesso(`Tenant "${atualizado.nome_fantasia || atualizado.razao_social}" atualizado com sucesso no Supabase!`);
        }}
      />

      {/* Modal de Confirmação de Exclusão no Supabase */}
      {modalExcluirAberto && tenantParaExcluir && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-700/80 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl p-6 space-y-5 animate-scaleUp">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-2xl text-rose-400">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white tracking-tight">Excluir Tenant / Cliente</h3>
                <p className="text-xs text-slate-400">Exclusão permanente no Supabase</p>
              </div>
            </div>

            {/* Alerta de Erro na Exclusão */}
            {erroExclusao && (
              <div className="p-3.5 bg-rose-500/15 border border-rose-500/40 rounded-xl text-rose-300 text-xs flex items-start gap-2.5 animate-fadeIn">
                <AlertCircle className="w-5 h-5 text-rose-400 flex-shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <span className="font-bold text-white block">Aviso de Bloqueio:</span>
                  <span className="text-[11px] block text-rose-200">{erroExclusao}</span>
                </div>
              </div>
            )}

            <div className="p-4 bg-slate-950/80 rounded-2xl border border-slate-800/80 space-y-2 text-xs">
              <p className="text-slate-300">
                Tem certeza que deseja remover o tenant{' '}
                <strong className="text-white font-semibold">
                  "{tenantParaExcluir.nome_fantasia || tenantParaExcluir.razao_social || tenantParaExcluir.nome}"
                </strong>?
              </p>
              <div className="text-[11px] text-slate-400 space-y-0.5 font-mono pt-1 border-t border-slate-900">
                <div>CNPJ/CPF: {tenantParaExcluir.cnpj_cpf || tenantParaExcluir.cnpj || 'Não informado'}</div>
                <div>Tipo de Conta: {tenantParaExcluir.tipo_conta.toUpperCase()}</div>
              </div>
            </div>

            <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl text-[11px] text-amber-300 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
              <span>
                Esta operação removerá o registro do Supabase e desvinculará todos os dados operacionais do tenant.
              </span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setModalExcluirAberto(false);
                  setTenantParaExcluir(null);
                  setErroExclusao(null);
                }}
                disabled={excluindo}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmarExcluir}
                disabled={excluindo}
                className="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-rose-950/50 transition-all cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-50"
              >
                {excluindo && <RefreshCw className="w-4 h-4 animate-spin" />}
                <span>{excluindo ? 'Excluindo no Supabase...' : 'Confirmar Exclusão'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
