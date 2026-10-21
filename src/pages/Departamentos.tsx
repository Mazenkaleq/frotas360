import React, { useState, useEffect } from 'react';
import { 
  Landmark, 
  Plus, 
  Building, 
  CheckCircle2, 
  AlertCircle, 
  X, 
  Phone, 
  UserCheck, 
  Truck,
  Pencil,
  Trash2,
  AlertTriangle
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { d1Api } from '../services/d1Api';
import { UnidadeDepartamento } from '../types';

export const Departamentos: React.FC = () => {
  const { tenantAtual, tenantAtivoId, veiculos, recarregarDepartamentos, excluirDepartamento: storeExcluirDepartamento } = useStore();
  const [departamentos, setDepartamentos] = useState<UnidadeDepartamento[]>([]);
  const [carregando, setCarregando] = useState(true);
  
  // Modais
  const [modalAberto, setModalAberto] = useState(false);
  const [depEditando, setDepEditando] = useState<UnidadeDepartamento | null>(null);
  const [depExcluindo, setDepExcluindo] = useState<UnidadeDepartamento | null>(null);

  // Form State
  const [nome, setNome] = useState('');
  const [sigla, setSigla] = useState('');
  const [responsavelNome, setResponsavelNome] = useState('');
  const [telefone, setTelefone] = useState('');

  const [salvando, setSalvando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  const tipoConta = tenantAtual?.tipo_conta || 'governo';
  const targetTid = tenantAtual?.id || tenantAtivoId;

  const carregarDepartamentos = async () => {
    try {
      setCarregando(true);
      if (!targetTid) {
        setDepartamentos([]);
        return;
      }
      const lista = await d1Api.getDepartamentos(targetTid);
      setDepartamentos(lista || []);
    } catch (e: any) {
      console.error('Erro ao carregar departamentos:', e);
      setErro('Falha ao carregar registros do Cloudflare D1.');
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => {
    carregarDepartamentos();
  }, [targetTid]);

  const abrirModalNovo = () => {
    setDepEditando(null);
    setNome('');
    setSigla('');
    setResponsavelNome('');
    setTelefone('');
    setErro(null);
    setModalAberto(true);
  };

  const abrirModalEditar = (dep: UnidadeDepartamento) => {
    setDepEditando(dep);
    setNome(dep.nome);
    setSigla(dep.sigla);
    setResponsavelNome(dep.responsavel_nome);
    setTelefone(dep.telefone);
    setErro(null);
    setModalAberto(true);
  };

  const handleSalvar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    if (!nome.trim() || !sigla.trim()) {
      setErro('Informe o nome e a sigla do órgão / departamento.');
      return;
    }

    try {
      setSalvando(true);

      if (depEditando) {
        // EDIÇÃO
        await d1Api.editarDepartamento(depEditando.id, {
          nome: nome.trim(),
          sigla: sigla.trim().toUpperCase(),
          responsavel_nome: responsavelNome.trim() || 'Gestor Designado',
          telefone: telefone.trim() || '(11) 3244-0000'
        });
        setSucesso(`Órgão "${sigla.toUpperCase()} - ${nome}" atualizado com sucesso no Cloudflare D1!`);
      } else {
        // INCLUSÃO
        if (!targetTid) {
          setErro('Erro de isolamento: Nenhuma entidade/tenant ativa selecionada.');
          return;
        }
        const novo = await d1Api.criarDepartamento({
          nome: nome.trim(),
          sigla: sigla.trim().toUpperCase(),
          responsavel_nome: responsavelNome.trim() || 'Gestor Designado',
          telefone: telefone.trim() || '(11) 3244-0000',
          tenant_id: targetTid
        });
        setSucesso(`Órgão "${novo.sigla} - ${novo.nome}" cadastrado com sucesso no Cloudflare D1!`);
      }

      await carregarDepartamentos();
      await recarregarDepartamentos();

      setTimeout(() => {
        setModalAberto(false);
        setSucesso(null);
        setDepEditando(null);
      }, 1200);
    } catch (err: any) {
      console.error('Erro ao gravar departamento:', err);
      setErro(`Erro ao gravar no Cloudflare D1: ${err.message || 'Falha de conexão'}`);
    } finally {
      setSalvando(false);
    }
  };

  const confirmarExclusao = async () => {
    if (!depExcluindo) return;
    try {
      setExcluindo(true);
      await storeExcluirDepartamento(depExcluindo.id);
      await carregarDepartamentos();
      setSucesso(`Unidade "${depExcluindo.sigla}" excluída com sucesso do Cloudflare D1!`);
      setDepExcluindo(null);
      setTimeout(() => setSucesso(null), 4000);
    } catch (err: any) {
      console.error('Erro ao excluir departamento:', err);
      setErro(`Falha ao excluir no Cloudflare D1: ${err.message || 'Erro inesperado'}`);
    } finally {
      setExcluindo(false);
    }
  };

  return (
    <div className="space-y-6 pb-12 animate-fadeIn max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-xl">
            {tipoConta === 'governo' ? (
              <Landmark className="w-6 h-6 text-sky-400" />
            ) : (
              <Building className="w-6 h-6 text-sky-400" />
            )}
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              {tipoConta === 'governo' ? 'Secretarias Municipais & Órgãos' : 'Departamentos, Filiais & Centros de Custo'}
            </h1>
            <p className="text-sm text-slate-400">
              {tipoConta === 'governo'
                ? 'Estrutura administrativa municipal para segregação de viaturas e chamados operacionais'
                : 'Segmentação de veículos por unidade de negócio ou filial da empresa'}
            </p>
          </div>
        </div>

        <button
          onClick={abrirModalNovo}
          className="flex items-center gap-2 px-4 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg shadow-brand-primary/25 transition-all cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{tipoConta === 'governo' ? '+ Nova Secretaria Municipal' : '+ Novo Departamento'}</span>
        </button>
      </div>

      {sucesso && (
        <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-emerald-400 text-xs flex items-center gap-2.5 animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span>{sucesso}</span>
        </div>
      )}

      {erro && (
        <div className="p-4 bg-rose-500/10 border border-rose-500/30 rounded-2xl text-rose-400 text-xs flex items-center justify-between gap-2.5 animate-fadeIn">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <span>{erro}</span>
          </div>
          <button onClick={() => setErro(null)} className="p-1 hover:text-white rounded">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ESTADO VAZIO AMIGÁVEL OU GRID */}
      {carregando ? (
        <div className="p-12 text-center text-slate-400 text-sm">
          <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary mb-3" />
          <p>Consultando dados reais no Cloudflare D1...</p>
        </div>
      ) : departamentos.length === 0 ? (
        <div className="bg-slate-900/40 p-12 rounded-3xl border border-slate-800 text-center max-w-xl mx-auto space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mx-auto text-sky-400">
            <Landmark className="w-7 h-7" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">
              {tipoConta === 'governo' ? 'Nenhuma Secretaria Municipal Cadastrada' : 'Nenhum Departamento Cadastrado'}
            </h3>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Nenhuma unidade administrativa foi encontrada no Cloudflare D1 para este tenant. Clique no botão abaixo para adicionar a primeira secretaria.
            </p>
          </div>
          <button
            onClick={abrirModalNovo}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{tipoConta === 'governo' ? '+ Cadastrar Secretaria Municipal' : '+ Cadastrar Departamento'}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {departamentos.map(dep => {
            const veiculosAlocados = veiculos.filter(v => String(v.departamento_id) === String(dep.id)).length;

            return (
              <div
                key={dep.id}
                className="bg-slate-900/70 p-5 rounded-2xl border border-slate-800 hover:border-slate-700 transition-all shadow-xl space-y-4 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="font-mono text-xs font-black px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-400 border border-sky-500/30">
                        {dep.sigla}
                      </span>
                      <h3 className="font-bold text-white text-sm mt-2 leading-tight">
                        {dep.nome}
                      </h3>
                    </div>

                    <div className="p-2 bg-slate-800 rounded-xl text-slate-400">
                      <Landmark className="w-4 h-4 text-brand-primary" />
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-3 mt-3 border-t border-slate-800/80 text-xs text-slate-300">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-500">
                        <UserCheck className="w-3.5 h-3.5 text-slate-400" /> Responsável:
                      </span>
                      <span className="font-medium text-white">{dep.responsavel_nome}</span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-500">
                        <Phone className="w-3.5 h-3.5 text-slate-400" /> Contato:
                      </span>
                      <span className="font-mono text-slate-400">{dep.telefone}</span>
                    </div>
                  </div>

                  <div className="p-2.5 mt-3 bg-slate-950 rounded-xl border border-slate-800/80 flex items-center justify-between text-xs">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-sky-400" /> Viaturas Vinculadas:
                    </span>
                    <span className="font-mono font-bold text-white">
                      {veiculosAlocados} veículos
                    </span>
                  </div>
                </div>

                {/* AÇÕES DE EDITAR E EXCLUIR */}
                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800/80">
                  <button
                    onClick={() => abrirModalEditar(dep)}
                    title="Editar Departamento"
                    className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold rounded-lg border border-slate-700 transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Editar</span>
                  </button>

                  <button
                    onClick={() => setDepExcluindo(dep)}
                    title="Excluir Departamento"
                    className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 text-xs font-semibold rounded-lg border border-rose-500/20 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL DE CADASTRO / EDIÇÃO */}
      {modalAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl my-6 animate-scaleUp">
            <div className="flex items-center justify-between p-6 border-b border-slate-800 bg-slate-950/80">
              <div className="flex items-center gap-2.5">
                <Landmark className="w-5 h-5 text-brand-primary" />
                <h3 className="text-base font-bold text-white">
                  {depEditando
                    ? (tipoConta === 'governo' ? 'Editar Secretaria Municipal' : 'Editar Departamento')
                    : (tipoConta === 'governo' ? 'Cadastrar Secretaria Municipal' : 'Cadastrar Departamento')}
                </h3>
              </div>
              <button
                onClick={() => setModalAberto(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {erro && (
              <div className="mx-6 mt-4 p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4" />
                <span>{erro}</span>
              </div>
            )}

            <form onSubmit={handleSalvar} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                  Nome do Órgão / Secretaria / Filial *
                </label>
                <input
                  type="text"
                  required
                  value={nome}
                  onChange={e => setNome(e.target.value)}
                  placeholder="Ex: Secretaria Municipal de Educação ou Filial Campinas"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                  Sigla Oficial *
                </label>
                <input
                  type="text"
                  required
                  value={sigla}
                  onChange={e => setSigla(e.target.value)}
                  placeholder="Ex: SME, GCM, SMS, FILIAL-01"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono uppercase text-white focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                  Nome do Secretário / Responsável
                </label>
                <input
                  type="text"
                  value={responsavelNome}
                  onChange={e => setResponsavelNome(e.target.value)}
                  placeholder="Ex: Dra. Mariana Vasconcelos"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                  Telefone / Ramal de Despacho
                </label>
                <input
                  type="text"
                  value={telefone}
                  onChange={e => setTelefone(e.target.value)}
                  placeholder="Ex: (11) 3244-1234"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                />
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
                  className="px-5 py-2 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg transition-all cursor-pointer"
                >
                  {salvando ? 'Salvando no D1...' : (depEditando ? 'Salvar Alterações' : 'Gravar Secretaria')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE CONFIRMAÇÃO DE EXCLUSÃO */}
      {depExcluindo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl p-6 space-y-4 animate-scaleUp">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-2xl">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Confirmar Exclusão</h3>
                <p className="text-xs text-slate-400">Esta ação executará um DELETE no Cloudflare D1</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Deseja realmente excluir permanentemente a unidade <strong className="text-white">"{depExcluindo.sigla} - {depExcluindo.nome}"</strong>?
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDepExcluindo(null)}
                disabled={excluindo}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmarExclusao}
                disabled={excluindo}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl shadow-lg shadow-rose-900/30 transition-all cursor-pointer"
              >
                {excluindo ? 'Excluindo...' : 'Sim, Excluir no D1'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
