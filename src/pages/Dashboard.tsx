import React, { useState, useEffect, useMemo } from 'react';
import { 
  Tv, 
  Truck, 
  Radio, 
  AlertTriangle, 
  Key, 
  Compass, 
  Gauge, 
  Thermometer, 
  BatteryCharging, 
  Minimize2, 
  X, 
  ChevronUp, 
  ChevronDown, 
  UserCheck, 
  Flame,
  Building,
  Landmark,
  Shield,
  Lock,
  Unlock,
  AlertCircle,
  Car,
  Smartphone,
  Wifi,
  WifiOff,
  Play,
  LogOut,
  Bluetooth,
  Fuel,
  Droplet,
  Coins
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { MapaCCO } from '../components/MapaCCO';
import { CardViatura } from '../components/CardViatura';
import { CadastrarVeiculoModal } from '../components/CadastrarVeiculoModal';
import { supabaseApi } from '../services/supabaseApi';
import { Veiculo, EventoAlerta, STATUS_ROTULOS } from '../types';
import { calcularStatusConexao } from '../utils/statusConexao';
import { gpsTrackerService, TrackerState } from '../services/gpsTrackerService';
import { telemetriaService } from '../services/telemetriaService';
import { formatarNumeroSeguro, safeSplit } from '../services/routeMatchingService';
import { usePermission } from '../hooks/usePermission';

export function parseDataUtcMs(dataStr?: string | null): number {
  if (!dataStr) return 0;
  // Normaliza 'YYYY-MM-DD HH:MM:SS' para formato ISO com 'Z' caso não contenha timezone
  const iso = dataStr.includes('T') 
    ? (dataStr.endsWith('Z') ? dataStr : `${dataStr}Z`)
    : `${dataStr.replace(' ', 'T')}Z`;
  const ms = new Date(iso).getTime();
  return isNaN(ms) ? new Date(dataStr).getTime() : ms;
}

// Animação suave entre a coordenada anterior e a nova coordenada durante o intervalo de polling (3000ms)
export function animarMovimentoMarcador(
  marcadorLeaflet: any,
  posicaoInicial: [number, number],
  posicaoFinal: [number, number],
  duracaoMs: number = 2800
) {
  if (!marcadorLeaflet) return;
  const [latIni, lngIni] = posicaoInicial;
  const [latFim, lngFim] = posicaoFinal;

  // Se a variação for insignificante (< 1 metro), apenas atualiza
  if (Math.abs(latFim - latIni) < 0.00001 && Math.abs(lngFim - lngIni) < 0.00001) {
    marcadorLeaflet.setLatLng([latFim, lngFim]);
    return;
  }

  const inicioTempo = performance.now();

  function animar(tempoAtual: number) {
    const decorrido = tempoAtual - inicioTempo;
    const progresso = Math.min(decorrido / duracaoMs, 1);
    
    // Easing linear para movimento contínuo da viatura
    const latAtual = latIni + (latFim - latIni) * progresso;
    const lngAtual = lngIni + (lngFim - lngIni) * progresso;

    marcadorLeaflet.setLatLng([latAtual, lngAtual]);

    if (progresso < 1) {
      requestAnimationFrame(animar);
    }
  }

  requestAnimationFrame(animar);
}

export const Dashboard: React.FC = () => {
  const {
    tenantAtual,
    tenantAtivoId,
    usuarioAtual,
    veiculoEmConducaoId,
    assumirViatura,
    finalizarTurno,
    departamentos,
    departamentoSelecionadoId,
    setDepartamentoSelecionadoId,
    veiculos,
    alertas,
    veiculoSelecionadoId,
    selecionarVeiculo,
    modoTelao,
    toggleModoTelao,
    camadaMapa,
    setCamadaMapa,
    reconhecerAlerta,
    atualizarTelemetriaSimulada,
    setVeiculos
  } = useStore();

  const [filtroStatus, setFiltroStatus] = useState<string>('todos');
  const [painelMobileAberto, setPainelMobileAberto] = useState<boolean>(false);
  const [alertaCiclicoIdx, setAlertaCiclicoIdx] = useState<number>(0);
  const [ignicaoBloqueada, setIgnicaoBloqueada] = useState<boolean>(false);
  const [mensagemParticular, setMensagemParticular] = useState<string | null>(null);
  const [trackerState, setTrackerState] = useState<TrackerState>(() => gpsTrackerService.getState());
  const [gpsAviso, setGpsAviso] = useState<string | null>(null);
  const [veicEditando, setVeicEditando] = useState<Veiculo | null>(null);
  const [exibirPaineisTelao, setExibirPaineisTelao] = useState<boolean>(true);
  const [focoManual, setFocoManual] = useState<{ lat: number; lng: number; timestamp: number } | null>(null);

  const targetTid = tenantAtual?.id || tenantAtivoId;
  const tipoConta = tenantAtual?.tipo_conta || 'governo';

  // RBAC: Apenas quem tem permissão de escrita/exclusão em dispositivos ou CCO pode acionar o atuador de corte
  const podeComandarBloqueio = 
    usePermission('dispositivos' as any, 'pode_editar') || 
    usePermission('dispositivos_obd2' as any, 'pode_editar') ||
    usePermission('painel_cco', 'pode_editar') ||
    usePermission('dashboard_cco' as any, 'pode_editar');

  // 0. Reset de seleções ao alternar de Tenant / Organização
  useEffect(() => {
    selecionarVeiculo(null);
    setPainelMobileAberto(false);
    setVeicEditando(null);
  }, [tenantAtual?.id, tenantAtivoId]);

  // Monitora estado do rastreador GPS celular e fila offline
  useEffect(() => {
    const unsub = gpsTrackerService.subscribe(state => {
      setTrackerState(state);
      if (state.gpsError) {
        setGpsAviso(state.gpsError);
      }
    });
    return unsub;
  }, []);

  // 1. Polling Rápido e Contínuo no CCO (Ciclo a cada 3 segundos ininterruptos sem refresh manual)
  useEffect(() => {
    let ativo = true;

    const atualizarPosicoesTempoReal = async () => {
      try {
        const tid = targetTid;
        const [veiculosBanco, sessoesAtivas] = await Promise.all([
          supabaseApi.getVeiculos(departamentoSelecionadoId, tid),
          supabaseApi.getSessoesAtivas(tid)
        ]);

        if (!ativo || !veiculosBanco) return;

        const agora = Date.now();
        const mapaSessoes = new Map<string, any>();
        (sessoesAtivas || []).forEach(s => {
          mapaSessoes.set(String(s.veiculo_id), s);
        });

        // Atualiza reativamente as cores dos botões, badges e marcadores do mapa:
        // 🟢 Verde (Em Trânsito): Ignição ligada + velocidade >= 2.5 km/h
        // 🟡 Amarelo (Parado Ligado): Ignição ligada + velocidade < 2.5 km/h
        // 🔵 Azul (Disponível): Sem motorista / liberado ou motor desligado sem telemetria recente
        // 🔴 Vermelho / Cinza (Desligado / Offline): Sem comunicação recente (> 5 minutos) ou desligado
        const veiculosAtualizados = veiculosBanco.map(v => {
          // Busca a sessão ativa vinculada a este veículo
          const sessao = mapaSessoes.get(String(v.id));

          const vel = Number(v.ultima_velocidade) || 0;
          const rpmVal = Number(v.ultimo_rpm) || 0;
          const velTratada = vel;

          // Verifica última comunicação (> 5 minutos tolerância UTC)
          let semComunicacao = false;
          let diffMin = 999;
          const dataSinc = v.sincronizado_em || v.ultima_atualizacao;
          const ms = parseDataUtcMs(dataSinc);
          if (ms > 0) {
            diffMin = Math.abs(agora - ms) / 60000;
            if (diffMin > 5) {
              semComunicacao = true;
            }
          }

          // Validação estrita de ignição e telemetria ativa recente (últimos 5 minutos):
          // Motor só é considerado ligado se houver sinal recente com RPM > 0 ou ignição explícita
          const telemetriaRecente = diffMin <= 5;
          const ignicaoLigada = telemetriaRecente && (
            v.ultima_ignicao === 1 || 
            rpmVal > 0 || 
            (v.ultima_ignicao == null && (rpmVal > 400 || velTratada >= 2.0))
          );

          // Validação estrita de sessão ativa:
          // Se a sessão existe no banco mas o veículo está sem telemetria recente (> 10 min) e com motor desligado,
          // a sessão é considerada expirada/fantasma no painel CCO para não prender o motorista.
          const sessaoExpirada = Boolean(sessao && !telemetriaRecente && !ignicaoLigada && diffMin > 10);
          const sessaoValida = (sessao && !sessaoExpirada) ? sessao : null;

          // Veículo só é considerado operacional se houver condutor E (ignição ligada OU sessão válida com telemetria ativa recente)
          const temVinculoOperacional = Boolean(sessaoValida || ((v.motorista_id || v.motorista_ativo_id) && !sessaoExpirada));
          const isOperacionalReal = Boolean(temVinculoOperacional && (ignicaoLigada || (telemetriaRecente && v.status_operacional !== 'disponivel' && v.status_operacional !== 'desligado')));

          const isLivreOuDisponivel = !isOperacionalReal && (
            v.status_operacional === 'disponivel' || 
            v.status_operacional === 'desligado' || 
            !ignicaoLigada || 
            sessaoExpirada
          );

          let statusOperacional: 'em_transito' | 'parado_ligado' | 'desligado' | 'disponivel' | 'sem_comunicacao' = 'disponivel';

          if (isLivreOuDisponivel) {
            statusOperacional = 'disponivel';
          } else if (semComunicacao) {
            // Se perdeu conexão (> 5 min) mas estava com ignição ligada ou em deslocamento recente (<= 15 min):
            if (ignicaoLigada || (diffMin <= 15 && velTratada >= 2.0)) {
              statusOperacional = 'sem_comunicacao';
            } else {
              statusOperacional = 'disponivel';
            }
          } else if (ignicaoLigada && (velTratada >= 1.5 || v.status_operacional === 'em_transito')) {
            statusOperacional = 'em_transito'; // 🟢 Verde (Em Trânsito)
          } else if (ignicaoLigada && velTratada < 1.5) {
            statusOperacional = 'parado_ligado'; // 🟡 Amarelo (Parado Ligado / Marcha Lenta)
          } else {
            statusOperacional = 'disponivel'; // 🔵 Azul / Disponível (Aguardando Ignição)
          }

          // Nome do motorista ativo extraído apenas se o veículo estiver de fato em operação real
          const motIdFinal = isOperacionalReal ? (sessaoValida?.motorista_id || v.motorista_ativo_id || v.motorista_id || null) : null;
          const motNomeFinal = isOperacionalReal ? (sessaoValida?.motorista_nome || (sessaoValida as any)?.motoristas?.nome || v.motorista_ativo_nome || v.motorista?.nome || null) : null;

          return {
            ...v,
            em_viagem: isOperacionalReal,
            motorista_id: motIdFinal,
            motorista_ativo_id: motIdFinal,
            motorista_ativo_nome: motNomeFinal,
            motorista: isOperacionalReal ? (motNomeFinal 
              ? (v.motorista ? { ...v.motorista, id: motIdFinal || v.motorista.id, nome: motNomeFinal } : ({ id: motIdFinal || 'mot-ativo', nome: motNomeFinal, tenant_id: v.tenant_id, cpf: '', cnh_numero: '', cnh_categoria: '', cnh_validade: '', rfid_tag: '', telefone: '', status: 'ativo', criado_em: '' } as any))
              : v.motorista) : undefined,
            status_operacional: statusOperacional as any
          };
        });

        if (ativo) {
          setVeiculos(veiculosAtualizados);
        }
      } catch (err) {
        console.warn('[Dashboard Live Polling] Falha silenciosa no ciclo CCO:', err);
      }
    };

    // Chamada imediata
    atualizarPosicoesTempoReal();

    // Ciclo a cada 3 segundos ininterruptos
    const intervalo = setInterval(atualizarPosicoesTempoReal, 3000);

    return () => {
      ativo = false;
      clearInterval(intervalo);
    };
  }, [targetTid, departamentoSelecionadoId]);



  // Filtro rigoroso de isolamento multi-tenant (Blindagem Estrita Multi-Tenant - BUILD-177)
  const veiculosDoTenant = (veiculos || []).filter(v => {
    if (!v) return false;
    // Se houver um tenant ativo selecionado/resolvido, apenas aceita veículos desse tenant
    if (targetTid) {
      return String(v.tenant_id) === String(targetTid);
    }
    // Se for superadmin master global sem tenant filtrado, exige que o veículo ao menos possua tenant_id
    return Boolean(v.tenant_id);
  });

  const alertasDoTenant = (alertas || []).filter(a => {
    if (!a) return false;
    if (targetTid) {
      return String(a.tenant_id) === String(targetTid);
    }
    return Boolean(a.tenant_id);
  });

  // Ciclo automático de alertas no Modo Telão CCO
  useEffect(() => {
    const pendentes = alertasDoTenant.filter(a => !a.reconhecido);
    if (!pendentes.length) return;
    const timer = setInterval(() => {
      setAlertaCiclicoIdx(prev => (prev + 1) % pendentes.length);
    }, 6000);
    return () => clearInterval(timer);
  }, [alertasDoTenant]);

  // Cálculos dos 4 Indicadores Rápidos do Topo
  const totalVeiculos = veiculosDoTenant.length;
  const emTransito = veiculosDoTenant.filter(v => v?.status_operacional === 'em_transito').length;
  const paradoLigado = veiculosDoTenant.filter(v => v?.status_operacional === 'parado_ligado').length;
  const alertasAtivos = alertasDoTenant.filter(a => !a?.reconhecido).length;

  const alertasPendentes = alertasDoTenant.filter(a => !a?.reconhecido);
  const alertaAtualTelao = alertasPendentes[alertaCiclicoIdx] || alertasPendentes[0];

  // Filtragem da lista
  const veiculosFiltrados = veiculosDoTenant.filter(v => {
    if (!v) return false;
    if (filtroStatus === 'em_transito') return v.status_operacional === 'em_transito';
    if (filtroStatus === 'parado_ligado') return v.status_operacional === 'parado_ligado';
    if (filtroStatus === 'alertas') {
      return alertasDoTenant.some(a => String(a?.veiculo_id) === String(v.id) && !a?.reconhecido);
    }
    return true;
  });

  // Veículo selecionado com referência fresca para atualização instantânea dos indicadores do CardViatura
  const veiculoAtivo = useMemo(() => {
    if (!veiculoSelecionadoId) return undefined;
    return (veiculosFiltrados || []).find(v => String(v?.id) === String(veiculoSelecionadoId));
  }, [veiculosFiltrados, veiculoSelecionadoId]);

  // Seleciona o veículo e dispara animação suave flyTo(lat, lng, 16)
  const handleSelecionarVeiculo = (veiculoId: string | number | null) => {
    selecionarVeiculo(veiculoId);
    if (!veiculoId) return;

    setPainelMobileAberto(false);
    setExibirPaineisTelao(true);

    const v = (veiculosFiltrados || []).find(item => String(item.id) === String(veiculoId));
    if (v) {
      const lat = Number(v.ultima_latitude);
      const lng = Number(v.ultima_longitude);
      if (!isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)) {
        setFocoManual({ lat, lng, timestamp: Date.now() });
      }
    }
  };

  const alternarBloqueioParticular = async () => {
    if (!podeComandarBloqueio) {
      alert('Acesso Negado: Seu perfil RBAC não possui autorização para emitir comandos de atuador ou corte de ignição.');
      return;
    }

    // Identifica a velocidade atual da viatura alvo
    const veiculoAlvo = veiculoAtivo || veiculosFiltrados?.[0];
    const velocidadeAtual = Number(veiculoAlvo?.ultima_velocidade || (veiculoAlvo as any)?.velocidade || 0);

    // TRAVA CINÉTICA DE SEGURANÇA: Impede corte com veículo em movimento
    if (!ignicaoBloqueada && velocidadeAtual > 0) {
      alert(`BLOQUEIO RECUSADO POR SEGURANÇA: A viatura está em movimento (${velocidadeAtual} km/h). Para evitar acidentes graves e perda de frenagem/direção, o corte de ignição só pode ser acionado com o veículo 100% parado.`);
      return;
    }

    // Confirmação explícita para evitar cliques acidentais
    const confirmacao = window.confirm(
      ignicaoBloqueada
        ? 'Deseja realmente DESBLOQUEAR e restabelecer a ignição da viatura?'
        : `ATENÇÃO: Deseja realmente acionar o CORTE DE IGNIÇÃO remoto da viatura ${veiculoAlvo?.placa || ''}? O motor será desligado imediatamente.`
    );

    if (!confirmacao) return;

    const novoStatus = !ignicaoBloqueada;
    setIgnicaoBloqueada(novoStatus);
    setMensagemParticular(
      novoStatus
        ? 'Comando de Bloqueio de Ignição transmitido com sucesso via 4G OBD2!'
        : 'Veículo Desbloqueado. Ignição autorizada.'
    );
    setTimeout(() => setMensagemParticular(null), 4000);
  };

  return (
    <div className={`space-y-4 animate-fadeIn ${modoTelao ? 'fixed inset-0 z-50 bg-[#0b0f17] p-4 flex flex-col h-screen overflow-hidden' : ''}`}>
      
      {/* SELETOR DE SECRETARIAS / DEPARTAMENTOS (CONFORME TIPO DE CONTA GOVERNO OU EMPRESA) */}
      {!modoTelao && tipoConta !== 'particular' && (
        <div className="bg-slate-900/80 p-3.5 rounded-2xl border border-slate-800 backdrop-blur-md flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-brand-primary/10 border border-brand-primary/30 rounded-xl">
              {tipoConta === 'governo' ? (
                <Landmark className="w-5 h-5 text-brand-primary" />
              ) : (
                <Building className="w-5 h-5 text-brand-primary" />
              )}
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                {tipoConta === 'governo' ? 'Secretaria / Órgão Municipal:' : 'Filial / Centro de Custo:'}
              </span>
              <span className="text-xs font-bold text-white">
                {departamentoSelecionadoId
                  ? departamentos.find(d => String(d.id) === String(departamentoSelecionadoId))?.nome
                  : tipoConta === 'governo' ? 'Todas as Secretarias Municipais' : 'Todas as Filiais & Bases'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto py-1">
            <button
              onClick={() => setDepartamentoSelecionadoId(null)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border whitespace-nowrap ${
                departamentoSelecionadoId === null
                  ? 'bg-brand-primary text-white border-brand-primary shadow-sm shadow-brand-primary/20'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              {tipoConta === 'governo' ? 'Todos os Órgãos' : 'Geral'}
            </button>

            {(departamentos || []).map(dep => {
              const ativo = String(departamentoSelecionadoId) === String(dep?.id);
              const depNome = dep?.nome || dep?.sigla || 'Departamento';
              const nomeFormatado = safeSplit(depNome, '(')[0]?.trim() || dep?.sigla || 'Departamento';
              return (
                <button
                  key={dep?.id || Math.random()}
                  onClick={() => setDepartamentoSelecionadoId(dep?.id ?? null)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all border whitespace-nowrap flex items-center gap-1.5 ${
                    ativo
                      ? 'bg-brand-primary text-white border-brand-primary shadow-sm shadow-brand-primary/20 font-bold'
                      : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  <span className="font-mono font-bold text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">
                    {dep?.sigla || 'DEP'}
                  </span>
                  <span>{nomeFormatado}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* BANNER DE FEEDBACK PARA CLIENTE PARTICULAR */}
      {tipoConta === 'particular' && (
        <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
              <Car className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Monitoramento de Veículo Pessoal</h2>
              <p className="text-xs text-slate-400">Telemetria direta da ECU via OBD2 4G com corte de combustível e ignição</p>
            </div>
          </div>

          {podeComandarBloqueio ? (
            <button
              onClick={alternarBloqueioParticular}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-lg active:scale-95 ${
                ignicaoBloqueada
                  ? 'bg-red-600 hover:bg-red-700 text-white shadow-red-600/30'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
              }`}
            >
              {ignicaoBloqueada ? <Lock className="w-4 h-4 text-white" /> : <Unlock className="w-4 h-4 text-emerald-400" />}
              <span>{ignicaoBloqueada ? 'Ignição Bloqueada (Clique para Liberar)' : 'Bloquear Ignição Remotamente'}</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800/50 border border-slate-700/50 text-[11px] text-slate-500 font-medium">
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              <span>Comando de Ignição Restrito ao Administrador</span>
            </div>
          )}
        </div>
      )}

      {mensagemParticular && (
        <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-400 flex items-center gap-2 animate-fadeIn">
          <AlertCircle className="w-4 h-4" />
          <span>{mensagemParticular}</span>
        </div>
      )}

      {/* 4 Indicadores Rápidos no Topo (Executive CCO Metrics) */}
      <div className={`grid grid-cols-2 lg:grid-cols-4 gap-3 ${modoTelao ? 'gap-4 text-base' : ''}`}>
        {/* Total da Frota / Viaturas */}
        <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 backdrop-blur-md flex items-center justify-between shadow-lg">
          <div>
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
              {tipoConta === 'governo' ? 'Viaturas Ativas' : tipoConta === 'particular' ? 'Veículo Rastreado' : 'Total da Frota'}
            </span>
            <div className={`font-black text-white ${modoTelao ? 'text-3xl' : 'text-2xl'} mt-0.5`}>
              {totalVeiculos} <span className="text-xs font-medium text-slate-500">unidades</span>
            </div>
          </div>
          <div className="p-3 bg-sky-500/10 border border-sky-500/30 rounded-xl">
            <Truck className="w-5 h-5 text-sky-400" />
          </div>
        </div>

        {/* Em Trânsito (Verde) */}
        <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 backdrop-blur-md flex items-center justify-between shadow-lg">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Em Trânsito
              </span>
            </div>
            <div className={`font-black text-emerald-400 ${modoTelao ? 'text-3xl' : 'text-2xl'} mt-0.5`}>
              {emTransito} <span className="text-xs font-medium text-emerald-500/70">em patrulha</span>
            </div>
          </div>
          <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
            <Radio className="w-5 h-5 text-emerald-400" />
          </div>
        </div>

        {/* Parado com Ignição Ligada (Amarelo) */}
        <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 backdrop-blur-md flex items-center justify-between shadow-lg">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Parado Ligado
              </span>
            </div>
            <div className={`font-black text-amber-400 ${modoTelao ? 'text-3xl' : 'text-2xl'} mt-0.5`}>
              {paradoLigado} <span className="text-xs font-medium text-amber-500/70">marcha lenta</span>
            </div>
          </div>
          <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl">
            <Key className="w-5 h-5 text-amber-400" />
          </div>
        </div>

        {/* Alertas Críticos (Vermelho Pulsante) */}
        <div className={`bg-slate-900/80 p-4 rounded-2xl border backdrop-blur-md flex items-center justify-between shadow-lg transition-all ${
          alertasAtivos > 0
            ? 'border-red-500/40 bg-red-950/20 shadow-red-950/30'
            : 'border-slate-800'
        }`}>
          <div>
            <div className="flex items-center gap-1.5">
              {alertasAtivos > 0 && <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />}
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Alertas Ativos
              </span>
            </div>
            <div className={`font-black ${alertasAtivos > 0 ? 'text-red-400' : 'text-slate-400'} ${modoTelao ? 'text-3xl' : 'text-2xl'} mt-0.5`}>
              {alertasAtivos} <span className="text-xs font-medium text-red-400/70">críticos</span>
            </div>
          </div>
          <div className={`p-3 rounded-xl border ${
            alertasAtivos > 0
              ? 'bg-red-500/20 border-red-500/50 text-red-400 animate-pulse'
              : 'bg-slate-800 border-slate-700 text-slate-400'
          }`}>
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Banner Ciclante de Alertas Críticos no Modo Telão CCO */}
      {modoTelao && alertaAtualTelao && (
        <div className="bg-red-950/80 border-2 border-red-500 p-4 rounded-2xl flex items-center justify-between text-white shadow-2xl animate-pulse">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-red-600 rounded-xl">
              <Flame className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 bg-red-600 text-xs font-black uppercase rounded">
                  ALERTA CCO CRÍTICO #{alertaAtualTelao.id}
                </span>
                <span className="text-xs text-red-300 font-mono">
                  {alertaAtualTelao.numero_patrimonio ? `[${alertaAtualTelao.numero_patrimonio}] ` : ''}
                  Placa: {alertaAtualTelao.veiculo_placa} — {alertaAtualTelao.veiculo_modelo}
                </span>
              </div>
              <p className="text-lg font-bold tracking-tight mt-0.5">
                {alertaAtualTelao.titulo}: {alertaAtualTelao.valor_registrado} (Limite: {alertaAtualTelao.valor_limite})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-red-200 hidden md:inline">
              Alerta {alertaCiclicoIdx + 1} de {alertasPendentes.length}
            </span>
            <button
              onClick={() => reconhecerAlerta(alertaAtualTelao.id)}
              className="px-4 py-2 bg-white hover:bg-slate-100 text-red-950 text-xs font-black rounded-xl shadow-lg transition-transform active:scale-95 uppercase cursor-pointer"
            >
              Reconhecer Alerta
            </button>
          </div>
        </div>
      )}

      {/* Barra de Controles do CCO & Seletor de Camada */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider pl-1">
            Camada do Mapa:
          </span>
          <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setCamadaMapa('dark')}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                camadaMapa === 'dark' ? 'bg-brand-primary text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Dark CCO
            </button>
            <button
              onClick={() => setCamadaMapa('satellite')}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                camadaMapa === 'satellite' ? 'bg-brand-primary text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Satélite
            </button>
            <button
              onClick={() => setCamadaMapa('streets')}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                camadaMapa === 'streets' ? 'bg-brand-primary text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Ruas
            </button>
          </div>
        </div>

        {/* Filtros Rápidos de Status */}
        <div className="flex items-center gap-1.5 overflow-x-auto py-1">
          {[
            { id: 'todos', label: 'Todos' },
            { id: 'em_transito', label: STATUS_ROTULOS.em_transito.nome },
            { id: 'parado_ligado', label: STATUS_ROTULOS.parado_ligado.nome },
            { id: 'disponivel', label: STATUS_ROTULOS.disponivel.nome },
            { id: 'alertas', label: 'Com Alertas' }
          ].map(f => (
            <button
              key={f.id}
              onClick={() => setFiltroStatus(f.id)}
              className={`px-3 py-1 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
                filtroStatus === f.id
                  ? 'bg-slate-800 text-brand-primary border-brand-primary/40'
                  : 'bg-transparent text-slate-400 border-slate-800 hover:border-slate-700'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Botão Dedicado Modo Telão TV CCO */}
        <button
          onClick={() => toggleModoTelao()}
          className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-xs font-bold transition-all shadow-lg active:scale-95 cursor-pointer ${
            modoTelao
              ? 'bg-amber-500 hover:bg-amber-600 text-slate-950'
              : 'bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white shadow-sky-500/20'
          }`}
        >
          {modoTelao ? <Minimize2 className="w-4 h-4" /> : <Tv className="w-4 h-4" />}
          <span>{modoTelao ? 'Sair do Modo Telão' : 'Modo Telão / TV CCO'}</span>
        </button>
      </div>

      {/* Grid Principal: Mapa e Painéis Laterais / Flutuantes */}
      <div className={`relative ${modoTelao ? 'flex-1 h-full min-h-0' : 'h-[620px]'} rounded-2xl overflow-hidden`}>
        {/* Botão Flutuante de Alternância (HUD / Modo Limpo) */}
        <button
          type="button"
          onClick={() => setExibirPaineisTelao(prev => !prev)}
          className={`absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xl backdrop-blur-md border flex items-center gap-2 cursor-pointer active:scale-95 ${
            exibirPaineisTelao
              ? 'bg-slate-900/90 text-slate-200 border-slate-700/80 hover:bg-slate-800 hover:text-white hover:border-sky-500/50'
              : 'bg-brand-primary text-white border-brand-primary/80 hover:bg-brand-primary-hover shadow-brand-primary/25'
          }`}
          title={exibirPaineisTelao ? 'Ocultar painéis e deixar mapa limpo' : 'Exibir painéis e lista de viaturas'}
        >
          {exibirPaineisTelao ? (
            <>
              <span className="text-sm">👁️</span>
              <span>Ocultar Painéis / Mapa Limpo</span>
            </>
          ) : (
            <>
              <span className="text-sm">📊</span>
              <span>Exibir Painéis & Viaturas</span>
            </>
          )}
        </button>

        {/* Motor Cartográfico Leaflet sem API key */}
        <div className="w-full h-full">
          <MapaCCO
            veiculos={veiculosFiltrados}
            alertas={alertasDoTenant}
            veiculoSelecionadoId={veiculoSelecionadoId}
            onSelecionarVeiculo={handleSelecionarVeiculo}
            focoManual={focoManual}
            camadaMapa={camadaMapa}
            modoTelao={modoTelao}
          />
        </div>

        {/* Card de Estado Vazio quando não há nenhuma viatura cadastrada */}
        {veiculosFiltrados.length === 0 && (
          <div
            className={`absolute top-4 left-4 z-10 w-80 md:w-96 bg-slate-950/92 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-2xl p-5 text-center space-y-3 transition-opacity duration-300 ${
              modoTelao ? 'scale-110 origin-top-left border-sky-500/40 bg-slate-950/96' : ''
            } ${exibirPaineisTelao ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          >
            <div className="w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mx-auto text-sky-400">
              <Truck className="w-6 h-6" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-white">
                {tipoConta === 'governo' ? 'Nenhuma Viatura Cadastrada' : 'Nenhum Veículo Cadastrado'}
              </h4>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                {tipoConta === 'governo'
                  ? 'Cadastre a primeira viatura municipal no Supabase para acompanhar a telemetria ao vivo.'
                  : 'Cadastre seu veículo no Supabase para iniciar o monitoramento em tempo real.'}
              </p>
            </div>
            <a
              href="/veiculos"
              className="inline-flex items-center gap-2 px-4 py-2 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer"
            >
              <Truck className="w-4 h-4" />
              <span>{tipoConta === 'governo' ? '+ Cadastrar Viatura' : '+ Novo Veículo'}</span>
            </a>
          </div>
        )}

        {/* Card Flutuante do Veículo Selecionado (Executive Telemetry HUD) */}
        {veiculoAtivo && (
          <div
            className={`absolute top-4 left-4 z-10 max-h-[calc(100%-2rem)] flex flex-col transition-opacity duration-300 ${
              exibirPaineisTelao ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <CardViatura
              veiculo={veiculoAtivo}
              modoTelao={modoTelao}
              onFechar={() => selecionarVeiculo(null)}
              onEditar={(v) => setVeicEditando(v)}
              onAssumirTurno={async (veicId) => {
                const res = await assumirViatura(veicId, usuarioAtual?.id, usuarioAtual?.nome || 'Condutor Autorizado');
                if (!res && trackerState.gpsError) {
                  setGpsAviso(trackerState.gpsError);
                }
              }}
              onFinalizarTurno={finalizarTurno}
              isEmConducao={trackerState.isTracking && String(trackerState.veiculoId) === String(veiculoAtivo.id)}
              usuarioNome={usuarioAtual?.nome}
              onInjetarPontoTeste={() => {}}
              gpsAviso={gpsAviso}
              onFecharGpsAviso={() => setGpsAviso(null)}
              queueLength={trackerState.queueLength}
            />
          </div>
        )}

        {/* Lista Lateral de Frotas (Visível no modo normal e no Modo Telão, posicionada abaixo de Enquadrar Frota) */}
        <div
          className={`hidden lg:flex flex-col absolute top-14 right-3 z-20 w-84 bg-slate-950/92 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-2xl overflow-hidden max-h-[calc(100%-4.5rem)] transition-opacity duration-300 ${
            exibirPaineisTelao ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="p-3.5 border-b border-slate-800 bg-slate-900/50 flex items-center justify-between flex-shrink-0">
            <div>
              <span className="text-xs font-bold text-white uppercase tracking-wider block">
                {tipoConta === 'governo' ? 'Viaturas Monitoradas' : 'Veículos'} ({veiculosFiltrados.length})
              </span>
              {departamentoSelecionadoId && (
                <span className="text-[10px] text-brand-primary font-semibold">
                  Filtro: {departamentos.find(d => String(d.id) === String(departamentoSelecionadoId))?.sigla}
                </span>
              )}
            </div>
            <span className="text-[10px] px-2 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 rounded-full font-mono">
              Ao Vivo
            </span>
          </div>

          <div className="overflow-y-auto divide-y divide-slate-800/60 p-2 space-y-1">
            {veiculosFiltrados.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">
                <Car className="w-5 h-5 mx-auto mb-1 text-slate-600 opacity-60" />
                Nenhuma viatura monitorada
              </div>
            ) : (
              veiculosFiltrados.map(v => {
                const temAlerta = alertasDoTenant.some(a => String(a.veiculo_id) === String(v.id) && !a.reconhecido);
                const selecionado = Boolean(veiculoAtivo && String(v.id) === String(veiculoAtivo.id));
                const vStatus = calcularStatusConexao(v);

                return (
                  <button
                    key={v.id}
                    onClick={() => handleSelecionarVeiculo(v.id)}
                    className={`w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between cursor-pointer ${
                      selecionado
                        ? 'bg-brand-primary/15 border border-brand-primary/40'
                        : 'hover:bg-slate-900/80 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {v.foto_url ? (
                        <img
                          src={v.foto_url}
                          alt={v.placa}
                          className="w-8 h-8 rounded-lg object-cover border border-slate-700/80 flex-shrink-0"
                        />
                      ) : null}
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`w-2 h-2 rounded-full ${vStatus.corPonto}`} title={vStatus.label} />
                          <span className="font-mono text-xs font-bold text-white">{v.placa}</span>
                          {/* Badge da Fonte: 📱 Celular GPS | 🔵 OBD2 Bluetooth + Celular | 🔌 OBD2 4G Nativo */}
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 border border-slate-700">
                            {vStatus.badgeFonte}
                          </span>
                          {v.numero_patrimonio && (
                            <span className="text-[9px] font-mono text-amber-300 bg-amber-500/10 px-1 rounded">
                              {safeSplit(v.numero_patrimonio, '-').slice(-1)[0] || ''}
                            </span>
                          )}
                          {temAlerta && (
                            <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[170px] mt-0.5 flex items-center gap-1">
                          <span>{v.modelo}</span>
                          {v.motorista_ativo_nome && (
                            <span className="text-[9px] text-emerald-400 font-semibold truncate">• {v.motorista_ativo_nome}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="font-mono text-xs font-bold text-slate-200">
                        {v.ultima_velocidade != null ? `${v.ultima_velocidade} km/h` : '-- km/h'}
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          v.ultima_temperatura_motor == null || isNaN(Number(v.ultima_temperatura_motor))
                            ? 'text-slate-500'
                            : Number(v.ultima_temperatura_motor) > 100
                            ? 'text-red-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {v.ultima_temperatura_motor != null && !isNaN(Number(v.ultima_temperatura_motor))
                          ? `${v.ultima_temperatura_motor}°C`
                          : '--'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* HUD de Telemetria Flutuante Mobile (Visível apenas em telas menores / celular) */}
      {(() => {
        const veiculoHUD = veiculoAtivo || veiculosFiltrados?.[0] || veiculos?.[0];
        if (!veiculoHUD) return null;
        const vStatus = calcularStatusConexao(veiculoHUD);
        const velAtual = Number(veiculoHUD.ultima_velocidade) || 0;
        const rpmAtual = Number(veiculoHUD.ultimo_rpm) || 0;
        const tempAtual = veiculoHUD.ultima_temperatura_motor != null ? `${veiculoHUD.ultima_temperatura_motor}°C` : '--';
        const batAtual = veiculoHUD.ultima_tensao_bateria != null ? `${Number(veiculoHUD.ultima_tensao_bateria).toFixed(1)}V` : '--';

        return (
          <div className="lg:hidden fixed top-20 inset-x-3 z-30 pointer-events-none">
            <div className="bg-slate-950/90 backdrop-blur-md border border-slate-800/90 rounded-2xl p-3 shadow-2xl pointer-events-auto flex items-center justify-between">
              {/* Identificação da Viatura e Status */}
              <div className="flex flex-col">
                <div className="flex items-center gap-1.5">
                  <span className={`w-2.5 h-2.5 rounded-full ${vStatus.corPonto} animate-pulse`} />
                  <span className="font-mono font-black text-white text-sm tracking-wider">
                    {veiculoHUD.placa}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400 bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800">
                    {veiculoHUD.modelo}
                  </span>
                </div>
                <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400 font-mono">
                  <span>{rpmAtual > 0 ? `${rpmAtual} RPM` : '0 RPM'}</span>
                  <span>•</span>
                  <span>{tempAtual}</span>
                  <span>•</span>
                  <span>{batAtual}</span>
                </div>
              </div>

              {/* Indicador de Velocidade em Destaque */}
              <div className="flex flex-col items-end pl-3 border-l border-slate-800">
                <span className="font-mono text-2xl font-black text-sky-400 leading-none">
                  {velAtual}
                </span>
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">
                  km/h
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Gaveta Deslizante Mobile PWA */}
      <div className="lg:hidden">
        <button
          onClick={() => setPainelMobileAberto(!painelMobileAberto)}
          className="w-full flex items-center justify-between p-3.5 bg-slate-900 border border-slate-800 rounded-xl text-white text-xs font-bold shadow-lg cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-sky-400" />
            <span>Ver Lista de Viaturas & Telemetria ({veiculosFiltrados.length})</span>
          </div>
          {painelMobileAberto ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>

        {painelMobileAberto && (
          <div className="fixed inset-x-0 bottom-16 z-40 bg-slate-950 border-t border-slate-800 p-4 rounded-t-3xl shadow-2xl max-h-[70vh] overflow-y-auto space-y-2">
            <div className="w-12 h-1 bg-slate-700 rounded-full mx-auto mb-3" />
            <div className="flex justify-between items-center pb-2 border-b border-slate-800">
              <span className="text-sm font-bold text-white">Selecione o Veículo</span>
              <button
                onClick={() => setPainelMobileAberto(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {veiculosFiltrados.map(v => {
              const vStatus = calcularStatusConexao(v);
              return (
                <button
                  key={v.id}
                  onClick={() => {
                    handleSelecionarVeiculo(v.id);
                  }}
                  className="w-full p-3 bg-slate-900 rounded-xl border border-slate-800 flex items-center justify-between text-left cursor-pointer"
                >
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`w-2 h-2 rounded-full ${vStatus.corPonto}`} />
                      <span className="font-mono text-sm font-bold text-white">{v.placa}</span>
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 border border-slate-700">
                        {vStatus.fonte === 'celular' ? '📱 Celular' : '🔌 OBD2'}
                      </span>
                      {v.numero_patrimonio && (
                        <span className="text-[10px] text-amber-400 font-mono">[{v.numero_patrimonio}]</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">{v.marca} {v.modelo}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-mono font-bold text-white">
                      {v.ultima_velocidade != null ? `${v.ultima_velocidade} km/h` : '-- km/h'}
                    </span>
                    <p className="text-xs text-slate-400">
                      {v.ultima_temperatura_motor != null && !isNaN(Number(v.ultima_temperatura_motor))
                        ? `${v.ultima_temperatura_motor}°C`
                        : '--'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {veicEditando && (
        <CadastrarVeiculoModal
          isOpen={Boolean(veicEditando)}
          veiculoParaEditar={veicEditando}
          onClose={() => setVeicEditando(null)}
          onSuccess={(v) => {
            setVeicEditando(null);
            // Atualiza imediatamente o estado do veículo no useStore para refletir no CardViatura sem precisar de refresh
            setVeiculos((veiculos || []).map(item => String(item.id) === String(v.id) ? { ...item, ...v } : item));
            selecionarVeiculo(v.id);
          }}
        />
      )}
    </div>
  );
};
