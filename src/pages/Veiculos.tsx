import React, { useState } from 'react';
import { 
  Truck, 
  Plus, 
  Search, 
  UserCheck, 
  Cpu, 
  CheckCircle2, 
  Landmark,
  Building,
  Trash2,
  AlertTriangle,
  AlertCircle,
  X,
  Radio,
  Play,
  LogOut,
  Bluetooth,
  Smartphone,
  QrCode,
  Pencil
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { usePermission } from '../hooks/usePermission';
import { Veiculo } from '../types';
import { calcularStatusConexao } from '../utils/statusConexao';
import { CadastrarVeiculoModal } from '../components/CadastrarVeiculoModal';
import { QRCodeViaturaModal } from '../components/QRCodeViaturaModal';

export const Veiculos: React.FC = () => {
  const { 
    veiculos, 
    setVeiculos,
    motoristas,
    tenantAtual, 
    tenantAtivoId, 
    usuarioAtual,
    veiculoEmConducaoId,
    assumirViatura,
    finalizarTurno,
    excluirVeiculo: storeExcluirVeiculo 
  } = useStore();
  const podeCriar = usePermission('gestao_veiculos', 'pode_criar') || usePermission('veiculos' as any, 'pode_criar');
  const podeEditar = usePermission('gestao_veiculos', 'pode_editar') || usePermission('veiculos' as any, 'pode_editar');
  const podeExcluir = usePermission('gestao_veiculos', 'pode_excluir') || usePermission('veiculos' as any, 'pode_excluir');

  const [busca, setBusca] = useState('');
  const [modalAberto, setModalAberto] = useState(false);
  const [veicEditando, setVeicEditando] = useState<Veiculo | null>(null);
  const [veicExcluindo, setVeicExcluindo] = useState<Veiculo | null>(null);
  const [veicQrCode, setVeicQrCode] = useState<Veiculo | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [assumindoId, setAssumindoId] = useState<string | number | null>(null);
  const [finalizandoId, setFinalizandoId] = useState<string | number | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const targetTid = tenantAtual?.id || tenantAtivoId;
  const tipoConta = tenantAtual?.tipo_conta || 'governo';

  const handleSucessoCadastro = (novoVeiculo: Veiculo) => {
    setMensagem(`Veículo ${novoVeiculo.placa} (${novoVeiculo.modelo}) cadastrado e integrado ao Supabase com sucesso!`);
    setTimeout(() => setMensagem(null), 5000);
  };

  const handleAssumirViatura = async (veiculo: Veiculo) => {
    try {
      setAssumindoId(veiculo.id);
      setErro(null);
      const nomeCondutor = usuarioAtual?.nome || 'Condutor Autorizado';
      const motoristaId = usuarioAtual?.id;
      const res = await assumirViatura(veiculo.id, motoristaId, nomeCondutor);
      if (res) {
        setMensagem(`Turno iniciado! Você assumiu a viatura ${veiculo.placa} (${veiculo.modelo}). Rastreamento ativo.`);
        setTimeout(() => setMensagem(null), 6000);
      } else {
        setErro(`Não foi possível iniciar o turno na viatura ${veiculo.placa}.`);
      }
    } catch (err: any) {
      console.error('Erro ao assumir viatura:', err);
      setErro(err?.message || 'Falha ao assumir viatura.');
    } finally {
      setAssumindoId(null);
    }
  };

  const handleFinalizarTurno = async (veiculo: Veiculo) => {
    try {
      setFinalizandoId(veiculo.id);
      setErro(null);
      const res = await finalizarTurno(veiculo.id);
      if (res) {
        setMensagem(`Turno encerrado! Viatura ${veiculo.placa} liberada para outros servidores.`);
        setTimeout(() => setMensagem(null), 6000);
      } else {
        setErro(`Não foi possível liberar a viatura ${veiculo.placa}.`);
      }
    } catch (err: any) {
      console.error('Erro ao finalizar turno:', err);
      setErro(err?.message || 'Falha ao finalizar turno.');
    } finally {
      setFinalizandoId(null);
    }
  };

  const confirmarExclusao = async () => {
    if (!veicExcluindo) return;
    const veiculoIdExcluir = veicExcluindo.id;
    const placaExcluir = veicExcluindo.placa;
    try {
      setExcluindo(true);
      // Atualização imediata do estado de veículos na interface
      setVeiculos((veiculos || []).filter(v => v.id !== veiculoIdExcluir && v.placa !== placaExcluir));
      await storeExcluirVeiculo(veiculoIdExcluir);
      setMensagem(`Viatura ${placaExcluir} excluída com sucesso!`);
      setVeicExcluindo(null);
      setTimeout(() => setMensagem(null), 5000);
    } catch (err: any) {
      console.error('Erro ao excluir veículo:', err);
      setErro(`Falha ao excluir viatura: ${err.message || 'Erro inesperado'}`);
    } finally {
      setExcluindo(false);
    }
  };

  const veiculosDoTenant = (veiculos || []).filter(v => {
    if (!v) return false;
    if (targetTid && v.tenant_id) {
      return String(v.tenant_id) === String(targetTid);
    }
    return true;
  });

  const buscaTermo = (busca || '').toLowerCase();
  const filtrados = veiculosDoTenant.filter(v =>
    (v?.placa || '').toLowerCase().includes(buscaTermo) ||
    (v?.modelo || '').toLowerCase().includes(buscaTermo) ||
    (v?.marca || '').toLowerCase().includes(buscaTermo) ||
    (v?.obd_mac_bluetooth && String(v.obd_mac_bluetooth).toLowerCase().includes(buscaTermo)) ||
    (v?.numero_patrimonio && String(v.numero_patrimonio).toLowerCase().includes(buscaTermo))
  );

  return (
    <div className="space-y-6 pb-12 animate-fadeIn max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
            <Truck className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              {tipoConta === 'governo' ? 'Gestão de Viaturas & Patrimônio Público' : 'Gestão de Veículos & Frotas'}
            </h1>
            <p className="text-sm text-slate-400">
              Controle de inventário, tombamento patrimonial, telemetria ECU associada e vínculo com condutores
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {podeCriar ? (
            <button
              onClick={() => setModalAberto(true)}
              className="flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-brand-primary hover:bg-brand-primary-hover active:scale-95 transition-all rounded-xl shadow-lg shadow-brand-primary/25 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{tipoConta === 'governo' ? '+ Cadastrar Viatura' : tipoConta === 'particular' ? '+ Cadastrar Meu Veículo' : '+ Novo Veículo'}</span>
            </button>
          ) : (
            <span className="text-xs text-slate-500 italic bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-800">
              Criação restrita por perfil RBAC
            </span>
          )}
        </div>
      </div>

      {/* Banner de Turno Ativo do Condutor */}
      {(() => {
        const viaturaConduzida = veiculos.find(v => String(v.id) === String(veiculoEmConducaoId));
        if (!viaturaConduzida) return null;
        const vStatus = calcularStatusConexao(viaturaConduzida);
        return (
          <div className="bg-gradient-to-r from-emerald-950/80 via-slate-900 to-slate-900 border-2 border-emerald-500/50 p-4 rounded-2xl shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4 animate-fadeIn">
            <div className="flex items-center gap-3.5">
              <div className="p-3 bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-emerald-400">
                <Radio className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-500 text-slate-950">
                    Seu Turno Está Ativo
                  </span>
                  <span className="text-sm font-mono font-bold text-white">
                    {viaturaConduzida.placa} - {viaturaConduzida.modelo}
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                    {vStatus.badgeFonte}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">
                  Transmitindo coordenadas e telemetria para o CCO • Condutor: <strong className="text-white">{usuarioAtual?.nome || 'Servidor Autorizado'}</strong>
                </p>
              </div>
            </div>

            <button
              onClick={() => handleFinalizarTurno(viaturaConduzida)}
              disabled={finalizandoId === viaturaConduzida.id}
              className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-xs font-bold rounded-xl shadow-lg shadow-rose-900/30 transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span>{finalizandoId === viaturaConduzida.id ? 'Liberando...' : 'Finalizar Turno / Liberar Viatura'}</span>
            </button>
          </div>
        );
      })()}

      {/* Alerta de Sucesso */}
      {mensagem && (
        <div className="flex items-center gap-3 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-emerald-400 text-sm animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span>{mensagem}</span>
        </div>
      )}

      {/* Alerta de Erro */}
      {erro && (
        <div className="flex items-center justify-between p-4 bg-rose-500/10 border border-rose-500/30 rounded-2xl text-rose-400 text-sm animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <span>{erro}</span>
          </div>
          <button onClick={() => setErro(null)} className="p-1 hover:text-white rounded">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Barra de Busca e Filtros */}
      <div className="flex items-center gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
          <input
            type="text"
            value={busca}
            onChange={e => setBusca(e.target.value)}
            placeholder={tipoConta === 'governo' ? "Buscar por placa, patrimônio (ex: PAT-2024), marca ou modelo..." : "Buscar veículo por placa, marca ou modelo..."}
            className="w-full pl-10 pr-4 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-brand-primary transition-colors font-sans"
          />
        </div>
        <span className="text-xs text-slate-400 pr-2 font-mono">
          {filtrados.length} {filtrados.length === 1 ? 'veículo' : 'veículos'}
        </span>
      </div>

      {/* ESTADO VAZIO AMIGÁVEL OU GRID DE CARDS */}
      {filtrados.length === 0 ? (
        <div className="bg-slate-900/40 p-12 rounded-3xl border border-slate-800 text-center max-w-xl mx-auto space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400">
            <Truck className="w-7 h-7" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">
              {busca ? 'Nenhum Veículo Encontrado' : (tipoConta === 'governo' ? 'Nenhuma Viatura Cadastrada' : 'Nenhum Veículo Cadastrado')}
            </h3>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              {busca
                ? `Não encontramos registros correspondentes à busca "${busca}".`
                : 'Não há veículos registrados no Supabase para este tenant. Clique no botão abaixo para cadastrar a primeira viatura com ou sem rastreador.'}
            </p>
          </div>
          {podeCriar && !busca && (
            <button
              onClick={() => setModalAberto(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{tipoConta === 'governo' ? '+ Cadastrar Viatura' : '+ Cadastrar Novo Veículo'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtrados.map(v => {
            const statusInfo = calcularStatusConexao(v);
            const isMinhaConducao = String(veiculoEmConducaoId) === String(v.id) || (usuarioAtual?.id && String(v.motorista_ativo_id) === String(usuarioAtual.id));

            return (
              <div
                key={v.id}
                className={`bg-slate-900/70 p-5 rounded-2xl border transition-all shadow-xl space-y-4 flex flex-col justify-between group ${
                  isMinhaConducao ? 'border-emerald-500/50 bg-emerald-950/10' : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-lg font-black text-white tracking-wider">
                          {v.placa} - {v.modelo}
                        </span>
                        {(() => {
                          const statusOperacionalTexto = v.status_operacional === 'em_transito' ? 'Em Trânsito' :
                            v.status_operacional === 'parado_ligado' ? 'Parado Ligado' : 
                            v.status_operacional === 'sem_comunicacao' ? 'Sem Conexão / Armazenando Localmente' : 'Desligado';
                          const labelConexaoLimpo = statusInfo.label?.trim().toLowerCase();
                          const rotuloNomeLimpo = statusOperacionalTexto.trim().toLowerCase();
                          if (labelConexaoLimpo && (rotuloNomeLimpo.includes(labelConexaoLimpo) || labelConexaoLimpo.includes(rotuloNomeLimpo))) {
                            return null;
                          }
                          return (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase border ${
                                v.status_operacional === 'em_transito'
                                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                                  : v.status_operacional === 'parado_ligado'
                                  ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                                  : 'bg-slate-800 text-slate-400 border-slate-700'
                              }`}
                            >
                              {statusOperacionalTexto}
                            </span>
                          );
                        })()}
                      </div>

                      {/* Badges de Rastreamento Híbrido & Conexão Real */}
                      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                        {/* Badge da Fonte: 📱 Celular GPS | 🔵 OBD2 Bluetooth + Celular | 🔌 OBD2 4G Nativo */}
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                          {statusInfo.badgeFonte}
                        </span>

                        {/* Badge de Status de Conexão */}
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex items-center gap-1 ${statusInfo.corBg} ${statusInfo.corTexto} ${statusInfo.corBorda}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.corPonto}`} />
                          {statusInfo.label}
                        </span>
                      </div>

                      {/* Patrimônio Público / Secretaria */}
                      {v.numero_patrimonio && (
                        <div className="flex items-center gap-1.5 mt-1.5">
                          <span className="text-[10px] font-mono font-bold text-amber-300 bg-amber-500/10 px-1.5 py-0.2 rounded border border-amber-500/20">
                            🏛️ {v.numero_patrimonio}
                          </span>
                          {v.departamento && (
                            <span className="text-[10px] font-bold text-sky-400 bg-sky-500/10 px-1.5 py-0.2 rounded border border-sky-500/20">
                              {v.departamento.sigla}
                            </span>
                          )}
                        </div>
                      )}

                      <p className="text-xs text-slate-400 mt-1">
                        {v.marca} • {v.ano} • {v.cor}
                      </p>
                      <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                        ⏱️ {statusInfo.ultimaColetaTexto}
                      </p>
                    </div>

                    <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-800/80 border border-slate-700 text-slate-400 flex items-center justify-center flex-shrink-0">
                      {v.foto_url ? (
                        <img
                          src={v.foto_url}
                          alt={v.placa}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Truck className="w-6 h-6 text-brand-primary" />
                      )}
                    </div>
                  </div>

                  {/* Vínculo de Condutor Atual e Dispositivo */}
                  <div className="space-y-2 pt-3 mt-2 border-t border-slate-800/80 text-xs">
                    <div className="flex items-center justify-between text-slate-300">
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <UserCheck className="w-4 h-4 text-sky-400" /> Condutor Atual:
                      </span>
                      <div className="text-right">
                        {(() => {
                          const motId = v.motorista_ativo_id || v.motorista_id;
                          const motEncontrado = motId ? (motoristas || []).find(m => String(m.id) === String(motId)) : null;
                          const nomeExibicao = v.motorista_ativo_nome || motEncontrado?.nome || v.motorista?.nome;
                          const ignicaoAtiva = v.ultima_ignicao === 1 || Number(v.ultimo_rpm || 0) > 0;
                          const emOperacaoReal = v.status_operacional !== 'disponivel' && v.status_operacional !== 'desligado' && ignicaoAtiva;
                          
                          if (nomeExibicao && emOperacaoReal) {
                            return (
                              <span className="font-bold text-emerald-400 flex items-center gap-1 justify-end">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                {nomeExibicao}
                                {isMinhaConducao && <span className="text-[10px] text-emerald-300 font-normal ml-1">(Você)</span>}
                              </span>
                            );
                          }
                          return <span className="text-slate-500 italic">Viatura Livre (Uso Compartilhado)</span>;
                        })()}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-slate-300">
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <Cpu className="w-4 h-4 text-amber-400" /> Dispositivo:
                      </span>
                      <span className="font-mono text-[11px] text-slate-300 text-right">
                        {v.tipo_fonte_rastreamento === 'obd_bluetooth'
                          ? `🔵 OBD2 BT (${v.nome_bluetooth || 'OBDII'}) + Celular`
                          : v.tipo_fonte_rastreamento === 'celular' || v.fonte_dado === 'celular'
                          ? '📱 Celular GPS (Uso Compartilhado)'
                          : v.tipo_fonte_rastreamento === 'hibrido'
                          ? `⚡ Híbrido: ${v.dispositivo?.operadora || '4G M2M'}`
                          : v.dispositivo
                          ? `🔌 ${v.dispositivo.operadora} (${v.dispositivo.protocolo.toUpperCase()})`
                          : '🔌 OBD2 4G Nativo'}
                      </span>
                    </div>

                    {v.obd_mac_bluetooth && (
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="flex items-center gap-1.5 text-slate-400">
                          <Bluetooth className="w-4 h-4 text-indigo-400" /> MAC OBD2:
                        </span>
                        <span className="font-mono text-[11px] font-bold text-cyan-300 bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 rounded-md">
                          {v.obd_mac_bluetooth}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Telemetria Resumida */}
                  <div className="grid grid-cols-3 gap-2 p-2.5 mt-3 bg-slate-950/80 rounded-xl border border-slate-800/80 text-center">
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase block font-semibold">Velocidade</span>
                      <strong className="text-xs font-mono text-white">{v.ultima_velocidade} km/h</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase block font-semibold">Temp. ECU</span>
                      <strong
                        className={`text-xs font-mono ${
                          v.ultima_temperatura_motor != null && v.ultima_temperatura_motor > 100 ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {v.ultima_temperatura_motor != null ? `${v.ultima_temperatura_motor} °C` : '--'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase block font-semibold">Bateria</span>
                      <strong className="text-xs font-mono text-white">
                        {v.ultima_tensao_bateria != null ? `${v.ultima_tensao_bateria} V` : '--'}
                      </strong>
                    </div>
                  </div>

                  {/* Odômetro e Chassi */}
                  <div className="flex items-center justify-between text-[11px] text-slate-500 pt-2">
                    <span>Chassi: <span className="font-mono text-slate-400">{v.chassi ? v.chassi.substring(0, 11) + '...' : 'N/I'}</span></span>
                    <span>Odômetro: <span className="font-mono text-slate-300 font-bold">{v.odometro_km.toLocaleString('pt-BR')} km</span></span>
                  </div>
                </div>

                {/* AÇÕES OPERACIONAIS: ASSUMIR / LIBERAR TURNO + EXCLUSÃO */}
                <div className="flex items-center justify-between pt-3 border-t border-slate-800/80 gap-2 flex-wrap">
                  <div>
                    {isMinhaConducao ? (
                      <button
                        onClick={() => handleFinalizarTurno(v)}
                        disabled={finalizandoId === v.id}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-xs font-bold rounded-xl shadow-lg shadow-rose-900/30 transition-all cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>{finalizandoId === v.id ? 'Liberando...' : 'Finalizar Turno / Liberar Viatura'}</span>
                      </button>
                    ) : (v.motorista_ativo_id && (v.ultima_ignicao === 1 || Number(v.ultimo_rpm || 0) > 0)) ? (
                      <div className="flex items-center gap-1.5 text-xs text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-xl border border-amber-500/20">
                        <Radio className="w-3.5 h-3.5 animate-pulse" />
                        <span>Em uso por <strong>{v.motorista_ativo_nome}</strong></span>
                      </div>
                    ) : (v.tipo_fonte_rastreamento === 'celular' || v.tipo_fonte_rastreamento === 'obd_bluetooth' || v.uso_compartilhado || !v.motorista_ativo_id) ? (
                      <button
                        onClick={() => handleAssumirViatura(v)}
                        disabled={assumindoId === v.id}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 bg-brand-primary hover:bg-brand-primary-hover active:scale-95 text-white text-xs font-bold rounded-xl shadow-lg shadow-brand-primary/25 transition-all cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{assumindoId === v.id ? 'Iniciando...' : 'Assumir Viatura / Iniciar Turno'}</span>
                      </button>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    {podeEditar && (
                      <button
                        onClick={() => setVeicEditando(v)}
                        title="Editar Viatura"
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 hover:text-amber-300 text-xs font-semibold rounded-lg border border-amber-500/30 transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Editar</span>
                      </button>
                    )}

                    <button
                      onClick={() => setVeicQrCode(v)}
                      title="Imprimir QR Code da Viatura"
                      className="flex items-center gap-1 px-2.5 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 hover:text-cyan-300 text-xs font-semibold rounded-lg border border-cyan-500/30 transition-colors cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>QR Code</span>
                    </button>

                    {podeExcluir && (
                      <button
                        onClick={() => setVeicExcluindo(v)}
                        title="Excluir Viatura"
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800/80 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 text-xs font-medium rounded-lg border border-slate-700/80 hover:border-rose-500/30 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Excluir</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL DE CONFIRMAÇÃO DE EXCLUSÃO DE VEÍCULO */}
      {veicExcluindo && podeExcluir && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl p-6 space-y-4 animate-scaleUp">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-2xl">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Excluir Viatura</h3>
                <p className="text-xs text-slate-400">Esta ação excluirá o registro permanentemente</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Deseja realmente excluir permanentemente a viatura <strong className="text-white">{veicExcluindo.placa}</strong>? Esta ação não poderá ser desfeita.
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setVeicExcluindo(null)}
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
                {excluindo ? 'Excluindo...' : 'Sim, Excluir Viatura'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assistente Unificado de Veículos e Rastreadores (Cadastro & Edição) */}
      {((modalAberto && podeCriar) || (Boolean(veicEditando) && podeEditar)) && (
        <CadastrarVeiculoModal
          isOpen={modalAberto || Boolean(veicEditando)}
          veiculoParaEditar={veicEditando}
          onClose={() => {
            setModalAberto(false);
            setVeicEditando(null);
          }}
          onSuccess={(v) => {
            if (veicEditando) {
              setMensagem(`Viatura ${v.placa} (${v.modelo}) atualizada com sucesso!`);
            } else {
              handleSucessoCadastro(v);
            }
            setVeicEditando(null);
            setTimeout(() => setMensagem(null), 5000);
          }}
        />
      )}

      {/* Modal de Impressão do Adesivo QR Code da Viatura */}
      <QRCodeViaturaModal
        isOpen={Boolean(veicQrCode)}
        onClose={() => setVeicQrCode(null)}
        veiculo={veicQrCode}
      />
    </div>
  );
};
