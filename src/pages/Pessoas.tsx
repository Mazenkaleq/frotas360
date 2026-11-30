import React, { useState, useEffect } from 'react';
import { 
  Users, 
  UserCheck, 
  Plus, 
  CheckCircle2, 
  AlertCircle, 
  X, 
  ShieldCheck, 
  Tag, 
  Phone, 
  Mail, 
  FileText,
  Building,
  Pencil,
  Trash2,
  AlertTriangle,
  Landmark,
  Search,
  Power,
  Key,
  QrCode,
  Camera,
  Upload
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { supabaseApi } from '../services/supabaseApi';
import { supabase, isSupabaseConfigured } from '../services/supabaseClient';
import { Motorista, Usuario, UnidadeDepartamento } from '../types';
import { CadastrarUsuarioModal } from '../components/CadastrarUsuarioModal';
import { QRCodeMotoristaModal } from '../components/QRCodeMotoristaModal';
import { QRCodeOBD4GModal } from '../components/QRCodeOBD4GModal';
import { compressImage } from '../utils/imageCompressor';
import { safeSplit } from '../services/routeMatchingService';

export const Pessoas: React.FC = () => {
  const { 
    tenantAtual, 
    tenantAtivoId, 
    perfis, 
    usuarios: storeUsuarios,
    carregarUsuarios,
    excluirUsuario: storeExcluirUsuario,
    editarUsuario: storeEditarUsuario,
    excluirMotorista: storeExcluirMotorista 
  } = useStore();

  const [abaAtiva, setAbaAtiva] = useState<'motoristas' | 'usuarios'>('motoristas');
  const [carregando, setCarregando] = useState(true);

  // Listas locais
  const [motoristas, setMotoristas] = useState<Motorista[]>([]);
  const [departamentos, setDepartamentos] = useState<UnidadeDepartamento[]>([]);

  // Modais de Motorista
  const [modalMotoristaAberto, setModalMotoristaAberto] = useState(false);
  const [motEditando, setMotEditando] = useState<Motorista | null>(null);
  const [motExcluindo, setMotExcluindo] = useState<Motorista | null>(null);
  const [motQrCode, setMotQrCode] = useState<Motorista | null>(null);
  const [motQrCodeOBD4G, setMotQrCodeOBD4G] = useState<Motorista | null>(null);

  // Modal de Usuário
  const [modalUsuarioAberto, setModalUsuarioAberto] = useState(false);
  const [usuarioEditando, setUsuarioEditando] = useState<Usuario | null>(null);
  const [usuarioExcluindo, setUsuarioExcluindo] = useState<Usuario | null>(null);

  // Filtros e Buscas
  const [buscaMotorista, setBuscaMotorista] = useState('');
  const [buscaUsuario, setBuscaUsuario] = useState('');
  const [filtroStatusUsuario, setFiltroStatusUsuario] = useState<'todos' | 'ativo' | 'inativo'>('todos');

  // Form Motorista
  const [motNome, setMotNome] = useState('');
  const [motCpf, setMotCpf] = useState('');
  const [motCnhNumero, setMotCnhNumero] = useState('');
  const [motCnhCategoria, setMotCnhCategoria] = useState('D');
  const [motCnhValidade, setMotCnhValidade] = useState('2028-12-31');
  const [motRfid, setMotRfid] = useState('');
  const [motTelefone, setMotTelefone] = useState('');
  const [motDepartamentoId, setMotDepartamentoId] = useState('');
  const [motFotoUrl, setMotFotoUrl] = useState('');

  // Feedback
  const [salvando, setSalvando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  const tipoConta = tenantAtual?.tipo_conta || 'governo';
  const targetTid = tenantAtual?.id || tenantAtivoId;

  const carregarDados = async () => {
    try {
      setCarregando(true);
      if (!targetTid) {
        setMotoristas([]);
        setDepartamentos([]);
        return;
      }
      const [mots, deps] = await Promise.all([
        supabaseApi.getMotoristas(targetTid),
        supabaseApi.getDepartamentos(targetTid),
        carregarUsuarios(targetTid)
      ]);
      setMotoristas(mots || []);
      setDepartamentos(deps || []);
    } catch (e: any) {
      console.error('Erro ao carregar pessoas/motoristas:', e);
      setErro('Falha ao carregar registros do Supabase.');
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => {
    carregarDados();
  }, [targetTid]);

  // Handlers Motorista
  const abrirModalNovoMotorista = () => {
    setMotEditando(null);
    setMotNome('');
    setMotCpf('');
    setMotCnhNumero('');
    setMotCnhCategoria('D');
    setMotCnhValidade('2028-12-31');
    setMotRfid(`RFID-${Date.now().toString().slice(-4)}`);
    setMotTelefone('');
    setMotDepartamentoId('');
    setMotFotoUrl('');
    setErro(null);
    setModalMotoristaAberto(true);
  };

  const abrirModalEditarMotorista = (mot: Motorista) => {
    setMotEditando(mot);
    setMotNome(mot.nome);
    setMotCpf(mot.cpf);
    setMotCnhNumero(mot.cnh_numero);
    setMotCnhCategoria(mot.cnh_categoria);
    setMotCnhValidade(mot.cnh_validade || '2028-12-31');
    setMotRfid(mot.rfid_tag);
    setMotTelefone(mot.telefone);
    setMotDepartamentoId(mot.departamento_id ? String(mot.departamento_id) : '');
    setMotFotoUrl(mot.foto_url || '');
    setErro(null);
    setModalMotoristaAberto(true);
  };

  const handleSalvarMotorista = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    if (!motNome.trim() || !motCpf.trim()) {
      setErro('Preencha os campos obrigatórios (Nome e CPF).');
      return;
    }

    try {
      setSalvando(true);

      if (motEditando) {
        await supabaseApi.editarMotorista(motEditando.id, {
          nome: motNome.trim(),
          cpf: motCpf.trim(),
          cnh_numero: motCnhNumero.trim() || '00000000000',
          cnh_categoria: motCnhCategoria,
          cnh_validade: motCnhValidade,
          rfid_tag: motRfid.trim() || `RFID-${Date.now().toString().slice(-4)}`,
          telefone: motTelefone.trim() || '(11) 98765-4321',
          departamento_id: motDepartamentoId || null,
          foto_url: motFotoUrl || ''
        });
        setSucesso(`Motorista "${motNome}" atualizado com sucesso no Supabase!`);
      } else {
        if (!targetTid) {
          setErro('Erro de isolamento: Nenhuma entidade selecionada.');
          return;
        }
        const novo = await supabaseApi.salvarMotorista({
          tenant_id: targetTid,
          departamento_id: motDepartamentoId || null,
          nome: motNome.trim(),
          cpf: motCpf.trim(),
          cnh_numero: motCnhNumero.trim() || '00000000000',
          cnh_categoria: motCnhCategoria,
          cnh_validade: motCnhValidade,
          rfid_tag: motRfid.trim() || `RFID-${Date.now().toString().slice(-4)}`,
          telefone: motTelefone.trim() || '(11) 98765-4321',
          status: 'ativo',
          foto_url: motFotoUrl || undefined
        });
        setSucesso(`Motorista "${novo.nome}" cadastrado com sucesso no Supabase!`);
      }

      await carregarDados();

      setTimeout(() => {
        setModalMotoristaAberto(false);
        setSucesso(null);
        setMotEditando(null);
      }, 1200);
    } catch (err: any) {
      console.error('Erro ao salvar motorista:', err);
      setErro(`Erro ao gravar no Supabase: ${err.message || 'Falha de conexão'}`);
    } finally {
      setSalvando(false);
    }
  };

  const confirmarExclusaoMotorista = async () => {
    if (!motExcluindo) return;
    try {
      setExcluindo(true);

      // Exclusão prioritária no Supabase
      if (isSupabaseConfigured && supabase) {
        const { error: sbError } = await supabase
          .from('motoristas')
          .delete()
          .eq('id', motExcluindo.id);

        if (sbError) {
          console.error('[Pessoas] Erro ao excluir motorista do Supabase:', sbError);
          throw new Error(sbError.message || 'Falha ao excluir no Supabase');
        }
      }

      // Atualiza também via store/local para consistência de cache
      try {
        await storeExcluirMotorista(motExcluindo.id);
      } catch (localErr) {
        console.warn('[Pessoas] Alerta secundário na sincronização local pós-exclusão Supabase:', localErr);
      }

      // Atualização imediata do estado da UI para sumir instantaneamente da tela
      setMotoristas(prev => prev.filter(m => String(m.id) !== String(motExcluindo.id)));
      
      setSucesso(`Condutor "${motExcluindo.nome}" excluído com sucesso do Supabase!`);
      setMotExcluindo(null);
      setTimeout(() => setSucesso(null), 4000);
    } catch (err: any) {
      console.error('Erro ao excluir motorista:', err);
      setErro(`Falha ao excluir condutor no Supabase: ${err.message || 'Erro inesperado'}`);
    } finally {
      setExcluindo(false);
    }
  };

  // Handlers Usuário
  const abrirModalNovoUsuario = () => {
    setUsuarioEditando(null);
    setModalUsuarioAberto(true);
  };

  const abrirModalEditarUsuario = (usr: Usuario) => {
    setUsuarioEditando(usr);
    setModalUsuarioAberto(true);
  };

  const handleSucessoUsuario = (usr: Usuario, isEdicao: boolean) => {
    setSucesso(
      isEdicao
        ? `Usuário "${usr.nome}" atualizado com sucesso no Supabase!`
        : `Usuário "${usr.nome}" cadastrado com sucesso no Supabase!`
    );
    setTimeout(() => setSucesso(null), 4000);
  };

  const confirmarExclusaoUsuario = async () => {
    if (!usuarioExcluindo) return;
    try {
      setExcluindo(true);
      await storeExcluirUsuario(usuarioExcluindo.id);
      setSucesso(`Usuário "${usuarioExcluindo.nome}" excluído com sucesso do Supabase!`);
      setUsuarioExcluindo(null);
      setTimeout(() => setSucesso(null), 4000);
    } catch (err: any) {
      console.error('Erro ao excluir usuário:', err);
      setErro(`Falha ao excluir usuário no Supabase: ${err.message || 'Erro inesperado'}`);
    } finally {
      setExcluindo(false);
    }
  };

  const alternarStatusUsuario = async (usr: Usuario) => {
    try {
      const novoAtivo = usr.ativo === 1 ? 0 : 1;
      await storeEditarUsuario(usr.id, {
        ativo: novoAtivo,
        perfil: usr.perfil
      });
      setSucesso(
        novoAtivo === 1
          ? `Usuário "${usr.nome}" ativado com sucesso!`
          : `Acesso do usuário "${usr.nome}" desativado!`
      );
      setTimeout(() => setSucesso(null), 3000);
    } catch (err: any) {
      setErro('Falha ao alterar status do usuário no Supabase.');
    }
  };

  // Filtragem Motoristas
  const motoristasFiltrados = motoristas.filter(m => {
    const termo = (buscaMotorista || '').toLowerCase();
    return (
      (m?.nome || '').toLowerCase().includes(termo) ||
      (m?.cpf || '').toLowerCase().includes(termo) ||
      (m?.cnh_numero || '').toLowerCase().includes(termo)
    );
  });

  // Filtragem Usuários
  const usuariosDoTenant = (storeUsuarios || []).filter(u => {
    if (!u) return false;
    if (targetTid && u.tenant_id) {
      return String(u.tenant_id) === String(targetTid);
    }
    return true;
  });

  const usuariosFiltrados = usuariosDoTenant.filter(u => {
    const termo = (buscaUsuario || '').toLowerCase();
    const bateBusca = (
      (u?.nome || '').toLowerCase().includes(termo) ||
      (u?.email || '').toLowerCase().includes(termo) ||
      (u?.perfil || '').toLowerCase().includes(termo) ||
      (u?.nome_perfil || '').toLowerCase().includes(termo)
    );
    if (!bateBusca) return false;

    if (filtroStatusUsuario === 'ativo') return u.ativo === 1;
    if (filtroStatusUsuario === 'inativo') return u.ativo === 0;
    return true;
  });

  return (
    <div className="space-y-6 pb-12 animate-fadeIn max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
            <Users className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              {tipoConta === 'governo' ? 'Servidores, Condutores & Operadores' : 'Motoristas & Usuários do Sistema'}
            </h1>
            <p className="text-sm text-slate-400">
              Separação modular entre condutores operacionais de viaturas e usuários com credenciais RBAC
            </p>
          </div>
        </div>

        {/* Botão de Ação dinâmico conforme a aba */}
        <button
          id="btn-cadastrar-pessoa"
          onClick={() => abaAtiva === 'motoristas' ? abrirModalNovoMotorista() : abrirModalNovoUsuario()}
          className="flex items-center gap-2 px-4 py-2.5 bg-brand-primary hover:bg-brand-primary-hover active:scale-95 text-white text-xs font-bold rounded-xl shadow-lg shadow-brand-primary/25 transition-all cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>
            {abaAtiva === 'motoristas'
              ? (tipoConta === 'governo' ? '+ Cadastrar Novo Condutor' : '+ Cadastrar Motorista')
              : '+ Cadastrar Novo Usuário'}
          </span>
        </button>
      </div>

      {/* Seletor de Abas Estilizado */}
      <div className="flex items-center gap-3 border-b border-slate-800 pb-3">
        <button
          id="tab-motoristas"
          onClick={() => setAbaAtiva('motoristas')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            abaAtiva === 'motoristas'
              ? 'bg-slate-800 text-brand-primary border border-brand-primary/40 shadow-sm'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          <span>🚗 Aba 1: Condutores & Motoristas ({motoristas.length})</span>
        </button>

        <button
          id="tab-usuarios"
          onClick={() => setAbaAtiva('usuarios')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            abaAtiva === 'usuarios'
              ? 'bg-slate-800 text-brand-primary border border-brand-primary/40 shadow-sm'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>👤 Aba 2: Usuários do Sistema & Operadores ({usuariosDoTenant.length})</span>
        </button>
      </div>

      {/* Alertas Globais */}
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

      {/* ============================================================== */}
      {/* CONTEÚDO DA ABA 1: CONDUTORES & MOTORISTAS                    */}
      {/* ============================================================== */}
      {abaAtiva === 'motoristas' && (
        <div className="space-y-4">
          {/* Barra de Busca de Motoristas */}
          <div className="flex items-center gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
              <input
                type="text"
                value={buscaMotorista}
                onChange={e => setBuscaMotorista(e.target.value)}
                placeholder="Buscar condutor por nome, CPF ou número da CNH..."
                className="w-full pl-10 pr-4 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-brand-primary"
              />
            </div>
            <span className="text-xs text-slate-400 pr-2 font-mono">
              {motoristasFiltrados.length} {motoristasFiltrados.length === 1 ? 'condutor' : 'condutores'}
            </span>
          </div>

          {carregando ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary mb-3" />
              <p>Carregando condutores do Supabase...</p>
            </div>
          ) : motoristasFiltrados.length === 0 ? (
            <div className="bg-slate-900/40 p-12 rounded-3xl border border-slate-800 text-center max-w-xl mx-auto space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400">
                <UserCheck className="w-7 h-7" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  {buscaMotorista ? 'Nenhum Condutor Encontrado' : 'Nenhum Condutor Cadastrado'}
                </h3>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {buscaMotorista
                    ? `Não encontramos registros para o termo "${buscaMotorista}".`
                    : 'Nenhum motorista ou condutor de viatura cadastrado no Supabase para este tenant. Clique no botão abaixo para adicionar.'}
                </p>
              </div>
              {!buscaMotorista && (
                <button
                  onClick={abrirModalNovoMotorista}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Cadastrar Primeiro Condutor</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-fadeIn">
              {motoristasFiltrados.map(m => {
                const depVinculado = departamentos.find(d => String(d.id) === String(m.departamento_id));

                return (
                  <div
                    key={m.id}
                    className="bg-slate-900/70 p-5 rounded-2xl border border-slate-800 hover:border-slate-700 transition-all shadow-xl space-y-4 flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {m.foto_url ? (
                            <img
                              src={m.foto_url}
                              alt={m.nome}
                              className="w-12 h-12 rounded-full object-cover border-2 border-emerald-400/80 shadow-md flex-shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-gradient-to-br from-emerald-600 to-teal-500 border-2 border-emerald-400/80 flex items-center justify-center text-white font-extrabold text-sm shadow-md flex-shrink-0 select-none">
                              {(() => {
                                const partes = safeSplit((m?.nome || '').trim(), ' ').filter(Boolean);
                                if (partes.length === 0) return 'CD';
                                if (partes.length === 1) return partes[0].substring(0, 2).toUpperCase() || 'CD';
                                return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
                              })()}
                            </div>
                          )}
                          <div>
                            <h3 className="font-bold text-white text-base leading-tight">{m.nome}</h3>
                            <span className="text-xs text-slate-400 font-mono">CPF: {m.cpf}</span>
                            {depVinculado && (
                              <div className="mt-1">
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-400 border border-sky-500/30 font-mono">
                                  🏛️ {depVinculado.sigla}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center font-bold text-sky-400 text-xs flex-shrink-0">
                          {m.cnh_categoria}
                        </div>
                      </div>

                      <div className="space-y-1.5 pt-3 mt-3 border-t border-slate-800/80 text-xs text-slate-300">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-slate-500">
                            <FileText className="w-3.5 h-3.5 text-slate-400" /> N.º CNH:
                          </span>
                          <span className="font-mono text-white">{m.cnh_numero} (Val: {m.cnh_validade || 'N/I'})</span>
                        </div>

                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-slate-500">
                            <Tag className="w-3.5 h-3.5 text-amber-400" /> Tag RFID:
                          </span>
                          <span className="font-mono font-bold text-amber-300">{m.rfid_tag}</span>
                        </div>

                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-slate-500">
                            <Phone className="w-3.5 h-3.5 text-slate-400" /> Telefone:
                          </span>
                          <span className="font-mono text-slate-400">{m.telefone}</span>
                        </div>
                      </div>
                    </div>

                    {/* AÇÕES DE QR CODE, EDITAR E EXCLUIR */}
                    <div className="flex flex-col gap-2 pt-3 border-t border-slate-800/80">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          onClick={() => setMotQrCode(m)}
                          title="Ver / Imprimir QR Code de Acesso"
                          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 hover:text-emerald-300 text-xs font-semibold rounded-lg border border-emerald-500/30 transition-colors cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>QR Code de Acesso</span>
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => abrirModalEditarMotorista(m)}
                            title="Editar Motorista"
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold rounded-lg border border-slate-700 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>

                          <button
                            onClick={() => setMotExcluindo(m)}
                            title="Excluir Motorista"
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 text-xs font-semibold rounded-lg border border-rose-500/20 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Excluir</span>
                          </button>
                        </div>
                      </div>

                      {/* Botão QR Code OBD2 4G logo abaixo de QR Code de Acesso */}
                      <button
                        onClick={() => setMotQrCodeOBD4G(m)}
                        title="Vincular ou Assumir Viatura com Rastreador OBD2 4G (SinoTrack ST-902L)"
                        className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 hover:text-sky-300 text-xs font-semibold rounded-lg border border-sky-500/30 transition-colors cursor-pointer"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>QR Code OBD2 4G</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* CONTEÚDO DA ABA 2: USUÁRIOS DO SISTEMA & OPERADORES (RBAC)      */}
      {/* ============================================================== */}
      {abaAtiva === 'usuarios' && (
        <div className="space-y-4">
          {/* Barra de Busca e Filtros de Usuários */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
              <input
                type="text"
                value={buscaUsuario}
                onChange={e => setBuscaUsuario(e.target.value)}
                placeholder="Buscar usuário por nome, e-mail corporativo ou perfil de acesso..."
                className="w-full pl-10 pr-4 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-brand-primary"
              />
            </div>

            {/* Filtro Rápido de Status */}
            <div className="flex items-center gap-1.5">
              {[
                { id: 'todos', label: 'Todos' },
                { id: 'ativo', label: 'Ativos' },
                { id: 'inativo', label: 'Inativos' }
              ].map(f => (
                <button
                  key={f.id}
                  onClick={() => setFiltroStatusUsuario(f.id as any)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all border cursor-pointer ${
                    filtroStatusUsuario === f.id
                      ? 'bg-brand-primary text-white border-brand-primary'
                      : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {usuariosFiltrados.length === 0 ? (
            <div className="bg-slate-900/40 p-12 rounded-3xl border border-slate-800 text-center max-w-xl mx-auto space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mx-auto text-sky-400">
                <ShieldCheck className="w-7 h-7" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  {buscaUsuario ? 'Nenhum Usuário Encontrado' : 'Nenhum Usuário Cadastrado'}
                </h3>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {buscaUsuario
                    ? `Não encontramos usuários correspondentes ao filtro "${buscaUsuario}".`
                    : 'Nenhum operador ou usuário de sistema cadastrado para esta entidade no Supabase. Clique no botão abaixo para adicionar.'}
                </p>
              </div>
              {!buscaUsuario && (
                <button
                  onClick={abrirModalNovoUsuario}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Cadastrar Primeiro Usuário</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-fadeIn">
              {usuariosFiltrados.map(u => {
                const depObj = departamentos.find(d => String(d.id) === String(u.departamento_id));
                const nomePerfil = u.nome_perfil || u.perfil || 'Operador CCO';
                const isAtivo = u.ativo === 1 || u.ativo === true;

                return (
                  <div
                    key={u.id}
                    className="bg-slate-900/70 p-5 rounded-2xl border border-slate-800 hover:border-slate-700 transition-all shadow-xl space-y-4 flex flex-col justify-between"
                  >
                    <div>
                      {/* Topo do Card com Nome e Badge de Status */}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-bold text-white text-base leading-tight">{u.nome}</h3>
                          <div className="flex items-center gap-1.5 mt-1">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase border flex items-center gap-1 ${
                                isAtivo
                                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                                  : 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                              }`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${isAtivo ? 'bg-emerald-400' : 'bg-rose-500'}`} />
                              {isAtivo ? 'Ativo' : 'Inativo'}
                            </span>
                          </div>
                        </div>

                        <div className="p-2.5 bg-slate-800/80 rounded-xl border border-slate-700 text-brand-primary">
                          <ShieldCheck className="w-5 h-5" />
                        </div>
                      </div>

                      {/* Informações detalhadas */}
                      <div className="space-y-2 pt-3 mt-3 border-t border-slate-800/80 text-xs text-slate-300">
                        {/* E-mail */}
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-slate-400">
                            <Mail className="w-3.5 h-3.5 text-slate-400" /> E-mail:
                          </span>
                          <span className="font-mono text-white text-[11px] truncate max-w-[170px]" title={u.email}>
                            {u.email}
                          </span>
                        </div>

                        {/* Perfil RBAC */}
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-slate-400">
                            <Key className="w-3.5 h-3.5 text-amber-400" /> Perfil RBAC:
                          </span>
                          <span className="font-semibold text-brand-primary text-right truncate max-w-[170px]" title={nomePerfil}>
                            {nomePerfil}
                          </span>
                        </div>

                        {/* Secretaria / Atuação */}
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-slate-400">
                            <Building className="w-3.5 h-3.5 text-sky-400" /> Secretaria:
                          </span>
                          <span className="font-medium text-slate-200 text-right truncate max-w-[170px]">
                            {u.secretaria_nome || (depObj ? `${depObj.sigla}` : 'Global (Todas)')}
                          </span>
                        </div>

                        {/* Data de Criação */}
                        {u.criado_em && (
                          <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                            <span>Cadastro:</span>
                            <span className="font-mono">{safeSplit(safeSplit(u?.criado_em, 'T')[0], ' ')[0] || ''}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Ações de Edição, Ativação e Exclusão */}
                    <div className="flex items-center justify-between pt-3 border-t border-slate-800/80 gap-2">
                      <button
                        onClick={() => alternarStatusUsuario(u)}
                        title={isAtivo ? 'Desativar acesso do usuário' : 'Ativar acesso do usuário'}
                        className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          isAtivo
                            ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border-amber-500/30'
                            : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{isAtivo ? 'Desativar' : 'Ativar'}</span>
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => abrirModalEditarUsuario(u)}
                          title="Editar Usuário"
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold rounded-lg border border-slate-700 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Editar</span>
                        </button>

                        <button
                          onClick={() => setUsuarioExcluindo(u)}
                          title="Excluir Usuário"
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 text-xs font-semibold rounded-lg border border-rose-500/20 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Excluir</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: MOTORISTA (NOVO / EDITAR)                              */}
      {/* ============================================================== */}
      {modalMotoristaAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 sm:p-6 overflow-hidden">
          <div className="bg-slate-900 border border-slate-700/80 rounded-3xl w-full max-w-lg max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-scaleUp">
            {/* Header Fixo */}
            <div className="flex items-center justify-between p-5 sm:p-6 border-b border-slate-800 bg-slate-950/90 flex-shrink-0">
              <div className="flex items-center gap-2.5">
                <UserCheck className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-bold text-white">
                  {motEditando ? 'Editar Condutor / Motorista' : 'Cadastrar Novo Condutor / Motorista'}
                </h3>
              </div>
              <button
                onClick={() => setModalMotoristaAberto(false)}
                className="text-slate-400 hover:text-white p-2 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSalvarMotorista} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              {erro && (
                <div className="mx-6 mt-4 p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-xs flex items-center gap-2 flex-shrink-0">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{erro}</span>
                </div>
              )}

              {/* Área com Scroll Vertical */}
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {/* Campo de Upload de Foto do Condutor com Pré-visualização Circular */}
              <div className="flex flex-col sm:flex-row items-center gap-4 p-4 bg-slate-950/80 rounded-2xl border border-slate-800/90 shadow-inner">
                <div className="relative group flex-shrink-0">
                  {motFotoUrl ? (
                    <img
                      src={motFotoUrl}
                      alt="Avatar do Condutor"
                      className="w-20 h-20 rounded-full object-cover border-2 border-emerald-400 shadow-lg shadow-emerald-500/10"
                    />
                  ) : (
                    <div className="w-20 h-20 rounded-full bg-slate-900 border-2 border-dashed border-slate-700 flex flex-col items-center justify-center text-slate-400">
                      <Camera className="w-7 h-7 text-slate-500 mb-0.5" />
                      <span className="text-[9px] font-semibold text-slate-500">Sem Foto</span>
                    </div>
                  )}
                </div>

                <div className="flex-1 text-center sm:text-left space-y-2">
                  <div className="flex items-center gap-2 justify-center sm:justify-start flex-wrap">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-sky-500/15 hover:bg-sky-500/25 text-sky-400 hover:text-sky-300 text-xs font-semibold rounded-xl border border-sky-500/30 cursor-pointer transition-all shadow-sm">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{motFotoUrl ? 'Trocar Foto' : 'Carregar Foto'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            try {
                              const compressed = await compressImage(file, { maxWidth: 240, maxHeight: 240, quality: 0.75 });
                              setMotFotoUrl(compressed);
                            } catch (err: any) {
                              setErro('Falha ao processar imagem: ' + (err.message || 'Arquivo inválido'));
                            }
                          }
                        }}
                      />
                    </label>

                    {motFotoUrl && (
                      <button
                        type="button"
                        onClick={() => setMotFotoUrl('')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 text-xs font-semibold rounded-xl border border-rose-500/20 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remover</span>
                      </button>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Formato quadrado <span className="text-emerald-400 font-semibold">WebP 240x240</span> ultracompacto (8-15 KB), processado via Canvas para persistência direta no Supabase.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                  Nome Completo do Condutor *
                </label>
                <input
                  type="text"
                  required
                  value={motNome}
                  onChange={e => setMotNome(e.target.value)}
                  placeholder="Ex: Carlos Eduardo Silva"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    CPF *
                  </label>
                  <input
                    type="text"
                    required
                    value={motCpf}
                    onChange={e => setMotCpf(e.target.value)}
                    placeholder="000.000.000-00"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    Categoria da CNH
                  </label>
                  <select
                    value={motCnhCategoria}
                    onChange={e => setMotCnhCategoria(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                  >
                    <option value="A">Categoria A (Motos)</option>
                    <option value="B">Categoria B (Leves / Automóveis)</option>
                    <option value="C">Categoria C (Carga)</option>
                    <option value="D">Categoria D (Vans / Ambulâncias / Coletivo)</option>
                    <option value="E">Categoria E (Pesados / Carretas)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    N.º da CNH
                  </label>
                  <input
                    type="text"
                    value={motCnhNumero}
                    onChange={e => setMotCnhNumero(e.target.value)}
                    placeholder="Ex: 04987654321"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    Validade da CNH
                  </label>
                  <input
                    type="date"
                    value={motCnhValidade}
                    onChange={e => setMotCnhValidade(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    Tag RFID de Identificação
                  </label>
                  <input
                    type="text"
                    value={motRfid}
                    onChange={e => setMotRfid(e.target.value)}
                    placeholder="Ex: RFID-A981"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    Telefone de Contato
                  </label>
                  <input
                    type="text"
                    value={motTelefone}
                    onChange={e => setMotTelefone(e.target.value)}
                    placeholder="(11) 98765-4321"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                  />
                </div>
              </div>

              {tipoConta !== 'particular' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase mb-1">
                    {tipoConta === 'governo' ? 'Secretaria Municipal / Órgão Alocado' : 'Departamento / Filial'}
                  </label>
                  <select
                    value={motDepartamentoId}
                    onChange={e => setMotDepartamentoId(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                  >
                    <option value="">Nenhum órgão fixo (condutor geral da frota)</option>
                    {departamentos.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.sigla} — {d.nome}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              </div>

              {/* Rodapé Fixo */}
              <div className="flex items-center justify-end gap-3 p-4 sm:p-5 border-t border-slate-800 bg-slate-950/90 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setModalMotoristaAberto(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="px-5 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg transition-all cursor-pointer flex items-center gap-2"
                >
                  {salvando ? 'Gravando no Supabase...' : (motEditando ? 'Salvar Alterações' : 'Cadastrar Condutor')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: EXCLUSÃO DE MOTORISTA                                   */}
      {/* ============================================================== */}
      {motExcluindo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl p-6 space-y-4 animate-scaleUp">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-2xl">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Confirmar Exclusão</h3>
                <p className="text-xs text-slate-400">Esta ação executará um DELETE no Supabase</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Deseja realmente remover o cadastro do condutor <strong className="text-white">"{motExcluindo.nome}"</strong> (CPF: {motExcluindo.cpf})?
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setMotExcluindo(null)}
                disabled={excluindo}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmarExclusaoMotorista}
                disabled={excluindo}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl shadow-lg shadow-rose-900/30 transition-all cursor-pointer"
              >
                {excluindo ? 'Excluindo...' : 'Sim, Excluir no Supabase'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: EXCLUSÃO DE USUÁRIO DO SISTEMA                         */}
      {/* ============================================================== */}
      {usuarioExcluindo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl p-6 space-y-4 animate-scaleUp">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-2xl">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Excluir Usuário</h3>
                <p className="text-xs text-slate-400">Esta ação executará um DELETE no Supabase</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Deseja realmente excluir o acesso do operador <strong className="text-white">"{usuarioExcluindo.nome}"</strong> ({usuarioExcluindo.email})? As permissões RBAC deste usuário serão revogadas.
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setUsuarioExcluindo(null)}
                disabled={excluindo}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmarExclusaoUsuario}
                disabled={excluindo}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl shadow-lg shadow-rose-900/30 transition-all cursor-pointer"
              >
                {excluindo ? 'Excluindo...' : 'Sim, Excluir no Supabase'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Dedicado de Cadastro / Edição de Usuário */}
      <CadastrarUsuarioModal
        isOpen={modalUsuarioAberto}
        onClose={() => {
          setModalUsuarioAberto(false);
          setUsuarioEditando(null);
        }}
        onSuccess={handleSucessoUsuario}
        usuarioParaEditar={usuarioEditando}
      />

      {/* Modal de Exibição e Impressão do QR Code de Acesso do Motorista */}
      <QRCodeMotoristaModal
        isOpen={Boolean(motQrCode)}
        onClose={() => setMotQrCode(null)}
        motorista={motQrCode}
      />

      {/* Modal de Exibição e Acesso do QR Code OBD2 4G (SinoTrack ST-902L) */}
      <QRCodeOBD4GModal
        isOpen={Boolean(motQrCodeOBD4G)}
        onClose={() => setMotQrCodeOBD4G(null)}
        motorista={motQrCodeOBD4G}
      />
    </div>
  );
};
