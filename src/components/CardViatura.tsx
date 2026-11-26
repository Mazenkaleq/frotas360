import React, { useMemo, useState, useRef, useEffect } from 'react';
import { 
  Truck, 
  Key, 
  Compass, 
  Gauge, 
  Thermometer, 
  BatteryCharging, 
  UserCheck,
  User, 
  Fuel, 
  Droplet,
  AlertTriangle,
  X,
  Clock,
  Play,
  LogOut,
  Bluetooth,
  Smartphone,
  AlertCircle,
  Pencil
} from 'lucide-react';
import { Veiculo, STATUS_ROTULOS } from '../types';
import { useStore } from '../store/useStore';
import { safeSplit } from '../services/routeMatchingService';
import { calcularStatusConexao } from '../utils/statusConexao';
import { telemetriaService } from '../services/telemetriaService';
import { supabaseApi } from '../services/supabaseApi';
import { ClusterAnalogico } from './telemetria/ClusterAnalogico';

interface CardViaturaProps {
  veiculo: Veiculo;
  modoTelao?: boolean;
  onFechar?: () => void;
  onEditar?: (veiculo: Veiculo) => void;
  onAssumirTurno?: (veiculoId: string | number) => void;
  onFinalizarTurno?: (veiculoId: string | number) => void;
  isEmConducao?: boolean;
  usuarioNome?: string;
  className?: string;
  onInjetarPontoTeste?: (veiculoId: string | number) => void;
  gpsAviso?: string | null;
  onFecharGpsAviso?: () => void;
  queueLength?: number;
}

function formatarDataHoraBR(dataStr?: string | null): string {
  if (!dataStr) return 'Agora';
  try {
    let s = String(dataStr).trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) s = s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z');
    const d = new Date(s);
    if (isNaN(d.getTime())) return dataStr;
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return dataStr;
  }
}

export const CardViatura: React.FC<CardViaturaProps> = ({
  veiculo,
  modoTelao = false,
  onFechar,
  onEditar,
  onAssumirTurno,
  onFinalizarTurno,
  isEmConducao = false,
  usuarioNome,
  className = '',
  onInjetarPontoTeste,
  gpsAviso,
  onFecharGpsAviso,
  queueLength = 0
}) => {
  if (!veiculo) return null;

  const statusInfo = calcularStatusConexao(veiculo);

  // Calcula métricas ECU via telemetriaService (MAF, RPM, Temperatura, Bateria)
  const telemetria = telemetriaService.calcularMetricas({
    velocidade_kmh: veiculo.ultima_velocidade,
    rpm: veiculo.ultimo_rpm,
    temperatura_motor: veiculo.ultima_temperatura_motor,
    nivel_combustivel_pct: veiculo.ultimo_nivel_combustivel,
    tensao_bateria_v: veiculo.ultima_tensao_bateria,
    tipo_combustivel: veiculo.tipo_combustivel,
    ignicao: veiculo.ultima_ignicao
  });

  // Identifica origem do dado de rastreamento
  const tipoFonte =
    (veiculo as any).tipo_fonte_rastreamento ||
    (veiculo as any).origem_rastreamento ||
    veiculo.fonte_dado ||
    veiculo.dispositivo?.tipo_fonte ||
    'celular';

  const isExclusivoCelular =
    (tipoFonte === 'celular' || (veiculo as any).origem_rastreamento === 'celular' || veiculo.tipo_fonte_rastreamento === 'celular') &&
    veiculo.tipo_fonte_rastreamento !== 'obd_bluetooth' &&
    veiculo.tipo_fonte_rastreamento !== 'obd_4g' &&
    (veiculo.tipo_fonte_rastreamento as string) !== 'obd2';

  const tooltipOBD = "Disponível com leitor OBD2 Bluetooth ou Rastreador 4G";

  // Parser UTC seguro para evitar distorção de fuso horário local
  const parseDataUtcLocal = (dataStr?: string | null): number => {
    if (!dataStr) return 0;
    const iso = dataStr.includes('T')
      ? (dataStr.endsWith('Z') ? dataStr : `${dataStr}Z`)
      : `${dataStr.replace(' ', 'T')}Z`;
    const ms = new Date(iso).getTime();
    return isNaN(ms) ? new Date(dataStr).getTime() : ms;
  };

  // Telemetria é exibida se houver dados válidos transmitidos (RPM, temperatura, velocidade)
  const estaAtivoOuEmTransito = veiculo.status_operacional === 'em_transito' || veiculo.status_operacional === 'parado_ligado';
  const dataRef = veiculo.sincronizado_em || veiculo.ultima_atualizacao;
  const dataRefMs = parseDataUtcLocal(dataRef);
  const tempoDesdeUltimaAtualizacao = dataRefMs > 0 ? (Date.now() - dataRefMs) : Infinity;
  // Tolerância de 5 minutos para comunicação ativa
  const sinalGpsValido = !isNaN(tempoDesdeUltimaAtualizacao) && tempoDesdeUltimaAtualizacao <= 300000;
  const temTelemetriaViva = Boolean(estaAtivoOuEmTransito && sinalGpsValido);
  
  // Se houver RPM ou temperatura válidos, libera a telemetria independente da fonte ser celular (BUILD-147)
  const temDadosEcuValidos = (veiculo.ultimo_rpm != null && Number(veiculo.ultimo_rpm) > 0) ||
                             (veiculo.ultima_temperatura_motor != null && !isNaN(Number(veiculo.ultima_temperatura_motor))) ||
                             (veiculo.ultima_tensao_bateria != null && !isNaN(Number(veiculo.ultima_tensao_bateria)));

  // Velocímetro OBD2 / Cluster: ativo se modalidade OBD ou se houver dados ECU reais
  const tipoRastreio = veiculo.tipo_fonte_rastreamento as string | undefined;
  const estaEmTransito = estaAtivoOuEmTransito;
  const isModalidadeOBD = tipoRastreio === 'obd_bluetooth' || tipoRastreio === 'obd2' || tipoRastreio === 'obd_4g' || Boolean((veiculo as any).leitor_obd_id || (veiculo as any).id_obd);
  
  // Sinal OBD2 Real ativo: requer comunicação viva, veículo em trânsito/parado ligado, ignição != 0 e RPM > 0 (BUILD-150)
  const ignicaoAtiva = veiculo.ultima_ignicao === 1 || (veiculo.ultima_ignicao == null && estaAtivoOuEmTransito);
  const temSinalObdReal = temTelemetriaViva && ignicaoAtiva && Number(veiculo.ultimo_rpm || 0) > 0;
  
  const semDadosOBD = !temSinalObdReal || !estaAtivoOuEmTransito || veiculo.ultima_ignicao === 0;

  const medidorOBDAtivo = isModalidadeOBD || temDadosEcuValidos;
  
  // Prioridade Absoluta da Velocidade OBD2 e Corte de Flutuação de GPS (< 4 km/h) (BUILD-151)
  const velBruta = Number(veiculo?.ultima_velocidade || (veiculo as any)?.velocidade || 0);
  const velocidadeKmh = (temSinalObdReal && (veiculo as any)?.dados_obd?.velocidade !== undefined)
    ? Number((veiculo as any).dados_obd.velocidade)
    : (velBruta < 4 ? 0 : velBruta);

  const rpmAtual = temSinalObdReal ? (Number(veiculo.ultimo_rpm) || 0) : 0;
  const intensidadeAceleracao = Math.min(100, Math.max(0, Math.round((velocidadeKmh / 140) * 60 + (rpmAtual / 6000) * 40)));

  // Aceleração instantânea (km/h por segundo) entre amostras consecutivas
  const amostraAnteriorRef = useRef<{ v: number; t: number } | null>(null);
  const [aceleracaoKmhS, setAceleracaoKmhS] = useState(0);
  useEffect(() => {
    if (!medidorOBDAtivo) {
      amostraAnteriorRef.current = null;
      setAceleracaoKmhS(0);
      return;
    }
    const agora = Date.now();
    const ant = amostraAnteriorRef.current;
    if (ant && agora - ant.t >= 500) {
      const dt = (agora - ant.t) / 1000;
      setAceleracaoKmhS(Math.max(-30, Math.min(30, (velocidadeKmh - ant.v) / dt)));
    }
    if (!ant || agora - ant.t >= 500) {
      amostraAnteriorRef.current = { v: velocidadeKmh, t: agora };
    }
  }, [velocidadeKmh, medidorOBDAtivo]);

  // Cálculo de tempo decorrido da sessão/turno
  const tempoDecorrido = useMemo(() => {
    const inicio = veiculo.turno_iniciado_em || (veiculo as any).sessao_iniciada_em || (veiculo as any).iniciado_em;
    if (!inicio) return null;
    const diffMs = Date.now() - new Date(inicio).getTime();
    if (isNaN(diffMs) || diffMs < 0) return null;
    const totalMin = Math.floor(diffMs / 60000);
    const horas = Math.floor(totalMin / 60);
    const minutos = totalMin % 60;
    if (horas > 0) {
      return `${horas}h ${minutos.toString().padStart(2, '0')}m`;
    }
    return `${minutos} min`;
  }, [veiculo.turno_iniciado_em, (veiculo as any).sessao_iniciada_em, (veiculo as any).iniciado_em]);

  const { motoristas, usuarioAtual, veiculos, setVeiculos } = useStore();
  const [lightbox, setLightbox] = useState<{ tipo: 'condutor' | 'veiculo' } | null>(null);
  const [liberandoForcado, setLiberandoForcado] = useState<boolean>(false);

  // Verificação de privilégios administrativos
  const isSuperAdmin = !!usuarioAtual?.is_superadmin;
  const perfilNome = (usuarioAtual?.nome_perfil || usuarioAtual?.perfil || '').toLowerCase();
  const isGestor = isSuperAdmin || perfilNome.includes('admin') || perfilNome.includes('gestor');

  const handleForcarLiberacaoAdmin = async () => {
    if (!window.confirm(`Deseja realmente encerrar a sessão deste veículo administrativamente? O veículo ficará disponível para outros condutores.`)) {
      return;
    }

    try {
      setLiberandoForcado(true);
      await supabaseApi.liberarViaturaForcadaAdmin(veiculo.id, `Liberação forçada pelo CCO por ${usuarioAtual?.nome || 'Admin'}`);
      
      // Atualiza o estado local do veículo
      if (setVeiculos && veiculos) {
        setVeiculos(veiculos.map(v => v.id === veiculo.id ? {
          ...v,
          motorista_id: null,
          motorista: undefined,
          motorista_ativo_id: null,
          motorista_ativo_nome: null,
          status_operacional: 'disponivel',
          em_viagem: false,
          ultima_ignicao: 0,
          ultima_velocidade: 0,
          ultima_atualizacao: 'Agora'
        } : v));
      }
      alert(`Viatura ${veiculo.placa} liberada com sucesso administrativamente.`);
      if (onFechar) onFechar();
    } catch (err: any) {
      alert(`Erro ao forçar liberação: ${err?.message || err}`);
    } finally {
      setLiberandoForcado(false);
    }
  };

  // 1. Condição estrita de condutor ativo em operação:
  // Requer ignição ativa (ou RPM > 0) e telemetria recente para não manter condutor preso em sessão fantasma
  const temCondutorAtivo = Boolean(
    veiculo.status_operacional !== 'disponivel' &&
    veiculo.status_operacional !== 'desligado' &&
    (ignicaoAtiva || (Number(veiculo.ultimo_rpm || 0) > 0)) &&
    (veiculo.em_viagem || veiculo.motorista_ativo_id || veiculo.motorista_id || veiculo.motorista_ativo_nome)
  );

  // Efeito de segurança: se a viatura estiver disponível ou sem condutor ativo, purga caches de condutor do localStorage
  useEffect(() => {
    if (!temCondutorAtivo || veiculo.status_operacional === 'disponivel') {
      try {
        const sessaoSalva = localStorage.getItem('frotas360_sessao_ativa');
        if (sessaoSalva) {
          try {
            const parsed = JSON.parse(sessaoSalva);
            if (String(parsed.veiculo_id) === String(veiculo.id)) {
              localStorage.removeItem('frotas360_sessao_ativa');
            }
          } catch {
            // Se formato não for JSON
          }
        }
        const turnoSalvo = localStorage.getItem('frotas360_turno_ativo');
        if (turnoSalvo) {
          try {
            const parsedTurno = JSON.parse(turnoSalvo);
            if (String(parsedTurno.veiculo_id) === String(veiculo.id)) {
              localStorage.removeItem('frotas360_turno_ativo');
            }
          } catch {
            // Se formato não for JSON
          }
        }
      } catch (e) {
        // Ignora erros de localStorage
      }
    }
  }, [temCondutorAtivo, veiculo.status_operacional, veiculo.id]);

  // Resolução dinâmica e reativa do motorista ativo (apenas se houver condutor ativo)
  const motoristaAtivo = useMemo(() => {
    if (!temCondutorAtivo) return null;
    const motId = veiculo.motorista_ativo_id || veiculo.motorista_id;
    if (motId) {
      const match = motoristas.find(m => String(m.id) === String(motId));
      if (match) return match;
    }
    if (veiculo.motorista) return veiculo.motorista;
    if (veiculo.motorista_ativo_nome) {
      const matchPorNome = motoristas.find(m => m.nome.toLowerCase() === veiculo.motorista_ativo_nome?.toLowerCase());
      if (matchPorNome) return matchPorNome;
      return {
        id: motId || 'mot-ativo',
        nome: veiculo.motorista_ativo_nome,
        tenant_id: veiculo.tenant_id,
        cpf: '',
        cnh_numero: '',
        cnh_categoria: 'B',
        cnh_validade: '',
        rfid_tag: '',
        telefone: '',
        status: 'ativo',
        criado_em: ''
      } as any;
    }
    return null;
  }, [temCondutorAtivo, veiculo.motorista_ativo_id, veiculo.motorista_id, veiculo.motorista_ativo_nome, veiculo.motorista, motoristas]);

  const condutorNome = temCondutorAtivo 
    ? (veiculo.motorista_ativo_nome || motoristaAtivo?.nome || veiculo.motorista?.nome || 'Condutor Autorizado') 
    : 'Viatura Disponível / Sem Condutor Ativo';
  const condutorFoto = temCondutorAtivo ? (motoristaAtivo?.foto_url || veiculo.motorista?.foto_url) : undefined;

  const obterIniciais = (nome?: string) => {
    if (!nome) return 'CD';
    const partes = safeSplit(nome.trim(), ' ').filter(Boolean);
    if (partes.length === 0) return 'CD';
    if (partes.length === 1) return partes[0].substring(0, 2).toUpperCase();
    return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
  };

  return (
    <div
      className={`w-72 sm:w-80 max-h-full overflow-y-auto custom-scrollbar bg-slate-950/92 backdrop-blur-xl border border-slate-800/90 rounded-2xl shadow-2xl p-2.5 sm:p-3 space-y-2 transition-all duration-300 ${
        modoTelao ? 'scale-105 origin-top-left border-sky-500/40 bg-slate-950/96' : ''
      } ${className}`}
    >
      {/* Header do Card com Miniatura da Viatura, Dados e Badges */}
      <div className="flex items-start justify-between pb-2 border-b border-slate-800 gap-1.5">
        <div className="flex items-start gap-2">
          {/* Miniatura do Veículo (36x36px arredondada) */}
          <div
            onClick={() => setLightbox({ tipo: 'veiculo' })}
            className="w-9 h-9 rounded-lg overflow-hidden bg-slate-900 border border-slate-700/80 hover:border-sky-400/80 transition-all cursor-pointer flex-shrink-0 flex items-center justify-center group shadow-md"
            title="Clique para ampliar detalhes da viatura"
          >
            {veiculo.foto_url ? (
              <img
                src={veiculo.foto_url}
                alt={`${veiculo.marca} ${veiculo.modelo}`}
                className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-slate-900 text-sky-400 group-hover:text-sky-300">
                <Truck className="w-4 h-4" />
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono text-sm font-black text-white tracking-wide">
                {veiculo.placa} - {veiculo.modelo}
              </span>
              {(() => {
                const rotulo = (STATUS_ROTULOS as Record<string, any>)[veiculo.status_operacional] || STATUS_ROTULOS.desligado;
                // Evita duplicar a pílula se o status_operacional for idêntico ao label de conexão (ex: "Sem Conexão / Armazenando Localmente")
                const labelConexaoLimpo = statusInfo.label?.trim().toLowerCase();
                const rotuloNomeLimpo = rotulo.nome?.trim().toLowerCase();
                if (labelConexaoLimpo && (rotuloNomeLimpo.includes(labelConexaoLimpo) || labelConexaoLimpo.includes(rotuloNomeLimpo))) {
                  return null;
                }
                return (
                  <span
                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase border ${rotulo.bg} ${rotulo.cor} ${rotulo.border}`}
                  >
                    {rotulo.nome}
                  </span>
                );
              })()}
            </div>

            {/* Badges de Rastreamento Híbrido: Fonte & Status Real de Conexão */}
            <div className="flex items-center gap-1 mt-1 flex-wrap">
              {/* Badge de Posse e Ocupação */}
              {temCondutorAtivo ? (
                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1 shadow-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>EM USO: {veiculo.motorista_ativo_nome || motoristaAtivo?.nome || 'Condutor Autorizado'}</span>
                  {veiculo.departamento?.sigla && (
                    <span className="text-emerald-200/70 font-normal">({veiculo.departamento.sigla})</span>
                  )}
                </span>
              ) : (
                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-slate-800/80 text-slate-400 border border-slate-700/80 flex items-center gap-1 shadow-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                  <span>VIATURA LIVRE</span>
                </span>
              )}

              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                {statusInfo.badgeFonte}
              </span>

              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border flex items-center gap-1 ${statusInfo.corBg} ${statusInfo.corTexto} ${statusInfo.corBorda}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.corPonto}`} />
                {statusInfo.label}
              </span>
            </div>

            {/* Exibição do Número de Patrimônio Público */}
            {veiculo.numero_patrimonio && (
              <div className="flex items-center gap-1 mt-1">
                <span className="text-[9px] font-mono font-bold text-amber-400 bg-amber-500/10 px-1 py-0.2 rounded border border-amber-500/20">
                  🏛️ {veiculo.numero_patrimonio}
                </span>
                {veiculo.departamento && (
                  <span className="text-[9px] font-bold text-sky-400 bg-sky-500/10 px-1 py-0.2 rounded border border-sky-500/20">
                    {veiculo.departamento.sigla}
                  </span>
                )}
              </div>
            )}

            <div className="text-[11px] text-slate-400 mt-0.5">
              {veiculo.marca} ({veiculo.ano})
            </div>
          </div>
        </div>

        <div className="flex flex-col items-end text-right">
          <div className="flex items-center gap-1 mb-0.5">
            {onEditar && (
              <button
                onClick={() => onEditar(veiculo)}
                className="text-amber-400 hover:text-amber-300 min-h-[32px] px-2 rounded-lg hover:bg-amber-500/10 border border-amber-500/30 transition-colors cursor-pointer flex items-center gap-1 text-[9px] font-bold"
                title="Editar Viatura"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Editar</span>
              </button>
            )}
            {onFechar && (
              <button
                onClick={onFechar}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-xl hover:bg-slate-800/80 active:bg-slate-700 transition-colors cursor-pointer touch-manipulation"
                title="Fechar painel da viatura"
                aria-label="Fechar painel da viatura"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
          <span className="text-[9px] font-mono text-slate-500">
            {statusInfo.ultimaColetaTexto}
          </span>
          <span className="text-[11px] font-mono text-slate-300">
            {formatarDataHoraBR(veiculo.ultima_atualizacao)}
          </span>
          {veiculo.precisao_gps && (
            <span className="text-[8px] font-mono text-sky-400 bg-sky-950/60 px-1 rounded mt-0.5 border border-sky-800/40">
              ±{veiculo.precisao_gps}m precisão
            </span>
          )}
        </div>
      </div>

      {/* Aviso de Permissão GPS se Rejeitada */}
      {gpsAviso && (
        <div className="mt-1.5 p-2 bg-amber-500/15 border border-amber-500/40 rounded-xl text-amber-300 text-[10px] flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 text-amber-400" />
            <span>Permissão de GPS necessária para rastreamento via celular. Ative a localização no navegador.</span>
          </div>
          {onFecharGpsAviso && (
            <button
              onClick={onFecharGpsAviso}
              className="p-0.5 text-amber-400 hover:text-white rounded"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* Condutor Atual Ativo com Miniatura Circular (28x28px) */}
      <div className="flex items-center justify-between py-1.5 border-b border-slate-800/80 text-xs">
        <div className="flex items-center gap-2 text-slate-300">
          {/* Miniatura Circular do Condutor */}
          <div
            onClick={() => temCondutorAtivo && setLightbox({ tipo: 'condutor' })}
            className={`w-7 h-7 rounded-full overflow-hidden bg-slate-900 border ${
              temCondutorAtivo 
                ? 'border-emerald-400/80 hover:border-cyan-400 cursor-pointer shadow-md' 
                : 'border-slate-700/60 cursor-default'
            } transition-all flex-shrink-0 flex items-center justify-center group`}
            title={temCondutorAtivo ? "Clique para ampliar detalhes do condutor" : "Viatura livre para condução"}
          >
            {temCondutorAtivo && condutorFoto ? (
              <img
                src={condutorFoto}
                alt={condutorNome}
                className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
              />
            ) : temCondutorAtivo ? (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-emerald-600 to-teal-500 text-white font-extrabold text-[10px] shadow-inner select-none">
                {obterIniciais(condutorNome)}
              </div>
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-slate-800 text-slate-400">
                <User className="w-3.5 h-3.5" />
              </div>
            )}
          </div>

          <div>
            <span className="text-[9px] text-slate-400 block font-medium leading-tight">Condutor Atual:</span>
            <span className="font-bold text-white text-xs flex items-center gap-1">
              {temCondutorAtivo ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-emerald-300 truncate max-w-[150px]">
                    {veiculo.motorista_ativo_nome || motoristaAtivo?.nome || condutorNome}
                  </span>
                </>
              ) : (
                <span className="text-slate-400 italic text-[11px] truncate max-w-[150px]">
                  Viatura Disponível / Sem Condutor Ativo
                </span>
              )}
            </span>
          </div>
        </div>
        {temCondutorAtivo && motoristaAtivo?.cnh_categoria ? (
          <span className="font-mono text-[10px] text-slate-500">
            CNH {motoristaAtivo.cnh_categoria}
          </span>
        ) : !temCondutorAtivo && onAssumirTurno ? (
          <button
            onClick={() => onAssumirTurno(veiculo.id)}
            className="px-2 py-0.5 text-[9px] font-bold text-sky-300 hover:text-white bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/30 rounded-lg transition-colors cursor-pointer flex items-center gap-1 shadow-sm"
          >
            <Play className="w-2.5 h-2.5 fill-current" />
            <span>Assumir Viatura</span>
          </button>
        ) : null}
      </div>

      {/* SEÇÃO 1: Telemetria de Combustível (Consumo & Nível de Tanque) */}
      <div className="grid grid-cols-2 gap-1.5 pt-1">
        {/* ⛽ Consumo Instantâneo (km/L) */}
        <div className="bg-slate-900/90 p-2 rounded-xl border border-slate-800" title={semDadosOBD ? tooltipOBD : undefined}>
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-1">
            <span className="flex items-center gap-1 font-semibold uppercase text-cyan-400">
              <Fuel className="w-3 h-3" /> Consumo
            </span>
            {semDadosOBD ? (
              <span className="text-[8px] font-bold px-1 py-0.2 rounded bg-slate-800 text-slate-400 border border-slate-700" title={tooltipOBD}>
                OBD2
              </span>
            ) : (
              <span className="font-mono text-[9px] text-slate-400 capitalize">
                {veiculo.tipo_combustivel || 'Flex'}
              </span>
            )}
          </div>
          <div className="mt-0.5">
            {semDadosOBD ? (
              <div className="flex items-center gap-1" title={tooltipOBD}>
                <span className="font-mono text-xs font-bold text-slate-500">--</span>
                <span className="text-[9px] text-slate-400 italic">{isExclusivoCelular ? 'Requer OBD2' : 'Sem corrida ativa'}</span>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-xs font-bold font-mono bg-cyan-500/10 text-cyan-300 border border-cyan-500/30">
                ⛽ {telemetria.texto_consumo}
              </span>
            )}
          </div>
        </div>

        {/* ⚡ VELOCIDADE EM TEMPO REAL */}
        <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800 flex flex-col justify-between shadow-md">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <div className="flex items-center gap-1.5 font-bold text-sky-400">
              <Gauge className="w-3.5 h-3.5"/>
              <span>VELOCIDADE</span>
            </div>
            <span className="text-[9px] font-semibold text-slate-500 uppercase">Tempo Real</span>
          </div>

          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-2xl font-black tracking-tight text-white font-mono">
              {velocidadeKmh}
            </span>
            <span className="text-xs font-bold text-slate-400">km/h</span>
          </div>

          {/* Barra de Intensidade / Dinâmica de Velocidade */}
          <div className="w-full bg-slate-800 rounded-full h-1.5 mt-2 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 rounded-full ${
                velocidadeKmh > 80
                  ? 'bg-rose-500'
                  : velocidadeKmh > 40
                  ? 'bg-amber-400'
                  : 'bg-emerald-400'
              }`}
              style={{
                width: `${Math.min(100, (velocidadeKmh / 120) * 100)}%`
              }}
            />
          </div>
        </div>
      </div>

      {/* SEÇÃO 2: Sensores de Saúde do Motor & ECU */}
      <div className="grid grid-cols-2 gap-1.5 pt-1">
        {/* COCKPIT CENTRAL UNIFICADO: TACÔMETRO / GIRO DO MOTOR & VELOCIDADE (GLOBAL PARA TODOS OS TENANTS) */}
        <div className="col-span-2 bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 border border-emerald-500/30 rounded-2xl p-3.5 shadow-xl relative overflow-hidden">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${estaAtivoOuEmTransito ? 'bg-emerald-400 animate-ping' : 'bg-slate-600'}`} />
              Tacômetro ECU • Giro do Motor
            </span>
            <span className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded-full border ${
              temSinalObdReal 
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' 
                : isModalidadeOBD
                ? 'bg-slate-800 text-slate-400 border-slate-700'
                : 'bg-sky-500/10 text-sky-300 border-sky-500/30'
            }`}>
              {temSinalObdReal ? 'RPM LIVE' : (isModalidadeOBD ? 'Sem Sinal OBD2' : 'Modo Celular GPS')}
            </span>
          </div>

          {/* Cluster Analógico Integrado: Temperatura (C-H), Tacômetro (RPM x100) e Combustível (E-F) */}
          <div className="my-1">
            <ClusterAnalogico
              rpm={temSinalObdReal && estaAtivoOuEmTransito ? Number(veiculo.ultimo_rpm || 0) : 0}
              temperatura={temSinalObdReal && estaAtivoOuEmTransito ? Number(veiculo.ultima_temperatura_motor || 0) : 0}
              nivelCombustivel={temSinalObdReal && estaAtivoOuEmTransito ? (veiculo.ultimo_nivel_combustivel ?? telemetria.nivel_tanque_pct) : null}
              ignicaoLigada={Boolean(veiculo.ultima_ignicao === 1 && estaAtivoOuEmTransito && temSinalObdReal)}
              tamanho="sm"
            />
          </div>

          {/* Rodapé Interno com Velocidade Real e Estado */}
          <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-800/80 text-[10px] text-slate-400 font-medium">
            <span>
              Velocidade {medidorOBDAtivo ? 'ECU' : 'GPS'}: <strong className="text-white font-mono">{velocidadeKmh} km/h</strong>
            </span>
            <span>
              {temSinalObdReal && estaAtivoOuEmTransito ? (
                <>Acelerador: <strong className="text-emerald-300 font-mono">{(Number(veiculo.ultimo_rpm) || 0) > 900 ? '⚡ Acionado' : 'Marcha Lenta'}</strong></>
              ) : (
                <span className="text-slate-400 italic">Sem sinal de hardware</span>
              )}
            </span>
          </div>
        </div>

        {/* 🌡️ Temperatura do Motor */}
        <div
          className={`p-2 rounded-xl border transition-all ${
            semDadosOBD
              ? 'bg-slate-900/90 border-slate-800'
              : telemetria.temperatura_status === 'critico'
              ? 'bg-red-950/60 border-red-500/80 shadow-lg shadow-red-950/50 animate-pulse'
              : telemetria.temperatura_status === 'alerta'
              ? 'bg-amber-950/40 border-amber-500/50'
              : 'bg-slate-900/90 border-slate-800'
          }`}
          title={semDadosOBD ? tooltipOBD : undefined}
        >
          <div className="flex items-center justify-between text-[10px] mb-0.5">
            <span className="flex items-center gap-1 font-semibold uppercase text-slate-400">
              <Thermometer
                className={`w-3 h-3 ${
                  semDadosOBD
                    ? 'text-slate-500'
                    : telemetria.temperatura_status === 'critico'
                    ? 'text-red-400'
                    : telemetria.temperatura_status === 'alerta'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              />
              Temp. Motor
            </span>
            {semDadosOBD ? (
              <span className="text-[8px] font-bold px-1.5 py-0.2 rounded bg-slate-800 text-slate-500 border border-slate-700 uppercase" title={tooltipOBD}>
                OFFLINE
              </span>
            ) : telemetria.temperatura_status === 'critico' ? (
              <span className="text-[8px] font-black uppercase text-red-400 bg-red-900/60 px-1 rounded animate-pulse">
                Crítico
              </span>
            ) : telemetria.temperatura_status === 'alerta' ? (
              <span className="text-[8px] font-bold uppercase text-amber-400 bg-amber-900/40 px-1 rounded">
                Alerta
              </span>
            ) : (
              <span className="text-[8px] font-bold uppercase text-emerald-400 bg-emerald-950/60 px-1 rounded">
                Normal
              </span>
            )}
          </div>
          {semDadosOBD ? (
            <div className="flex items-center gap-1 mt-0.5" title={tooltipOBD}>
              <span className="font-mono text-base font-bold text-slate-500">--</span>
              <span className="text-[10px] text-slate-500">°C</span>
            </div>
          ) : (
            <div
              className={`text-base font-black font-mono ${
                telemetria.temperatura_status === 'critico'
                  ? 'text-red-400'
                  : telemetria.temperatura_status === 'alerta'
                  ? 'text-amber-400'
                  : 'text-emerald-400'
              }`}
            >
              {veiculo.ultima_temperatura_motor ?? telemetria.temperatura_motor}{' '}
              <span className="text-[10px] font-normal">°C</span>
            </div>
          )}
        </div>

        {/* 🔋 Bateria / Alternador (V) */}
        <div className="bg-slate-900/90 p-2 rounded-xl border border-slate-800" title={semDadosOBD ? tooltipOBD : undefined}>
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-0.5">
            <span className="flex items-center gap-1 font-semibold uppercase">
              <BatteryCharging className="w-3 h-3 text-amber-400" /> Tensão
            </span>
            {semDadosOBD ? (
              <span className="text-[8px] font-bold px-1.5 py-0.2 rounded bg-slate-800 text-slate-500 border border-slate-700 uppercase" title={tooltipOBD}>
                OFFLINE
              </span>
            ) : (
              <span className="font-mono text-[9px] text-slate-500">Volts</span>
            )}
          </div>
          {semDadosOBD ? (
            <div className="flex items-baseline gap-1 mt-0.5" title={tooltipOBD}>
              <span className="font-mono text-base font-bold text-slate-500">--</span>
              <span className="text-[10px] text-slate-500 font-normal">V</span>
              <span className="text-[9px] text-slate-500 italic ml-1">Sem sinal OBD2</span>
            </div>
          ) : (
            <div className="text-base font-black text-white font-mono">
              {veiculo.ultima_tensao_bateria != null && !isNaN(Number(veiculo.ultima_tensao_bateria))
                ? Number(veiculo.ultima_tensao_bateria).toFixed(1)
                : (telemetria.tensao_v !== null && telemetria.tensao_v !== undefined && !isNaN(Number(telemetria.tensao_v))
                  ? Number(telemetria.tensao_v).toFixed(1)
                  : '--')}{' '}
              <span className="text-[10px] font-normal text-slate-400">V</span>
            </div>
          )}
        </div>

        {/* Status da Ignição & RPM */}
        <div className="bg-slate-900/90 p-2 rounded-xl border border-slate-800" title={semDadosOBD ? tooltipOBD : undefined}>
          <div className="flex items-center justify-between text-slate-400 text-[10px] mb-0.5">
            <span className="flex items-center gap-1 font-semibold uppercase">
              <Key className="w-3 h-3 text-purple-400" /> Ignição
            </span>
            <span className="font-mono text-[9px] text-slate-500">
              {temSinalObdReal ? `${rpmAtual} rpm` : (isModalidadeOBD ? 'Sem Sinal' : 'OBD2')}
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span
              className={`w-2 h-2 rounded-full ${
                estaAtivoOuEmTransito && (!isModalidadeOBD || temSinalObdReal)
                  ? 'bg-emerald-400 shadow-sm shadow-emerald-400'
                  : 'bg-slate-600'
              }`}
            />
            <span className="text-xs font-bold text-white uppercase">
              {estaAtivoOuEmTransito && (!isModalidadeOBD || temSinalObdReal) ? 'Ligada' : 'DESLIGADA / OFF-LINE'}
            </span>
          </div>
        </div>
      </div>

      {/* Rumo e Odômetro */}
      <div className="flex items-center justify-between pt-1.5 mt-0.5 border-t border-slate-800/80 text-[10px] text-slate-400">
        <span className="flex items-center gap-1">
          <Compass className="w-3 h-3 text-slate-500" />
          Rumo: <strong className="text-slate-200">{veiculo.ultimo_rumo}°</strong>
        </span>
        <span>
          Odômetro: <strong className="text-slate-200 font-mono">{(veiculo.odometro_km ?? 0).toLocaleString('pt-BR')} km</strong>
        </span>
      </div>

      {/* Painel Operacional de Turno & Condução */}
      <div className="mt-1.5 pt-1.5 border-t border-slate-800/90 flex items-center justify-between gap-1.5">
        {isEmConducao || (temCondutorAtivo && veiculo.motorista_ativo_id) ? (
          <div className="flex items-center justify-between w-full bg-emerald-950/40 p-2 rounded-xl border border-emerald-500/30">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              <div>
                <span className="text-[10px] font-bold text-emerald-300 block">
                  {statusInfo.badgeFonte} Ativo
                </span>
                <span className="text-[8px] text-emerald-400/80">
                  {veiculo.motorista_ativo_nome ? `Condutor: ${veiculo.motorista_ativo_nome}` : `Sessão: ${usuarioNome || 'Ativa'}`}
                  {queueLength > 0 ? ` • Fila: ${queueLength}` : ' • Sincronizado'}
                </span>
              </div>
            </div>
            {onFinalizarTurno && (
              <button
                onClick={() => onFinalizarTurno(veiculo.id)}
                className="px-2 py-1 text-[9px] font-bold text-rose-300 hover:text-white bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 rounded-lg cursor-pointer flex items-center gap-1 transition-colors"
              >
                <LogOut className="w-2.5 h-2.5" />
                <span>Liberar Viatura</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between w-full bg-slate-900/60 p-1.5 rounded-xl border border-slate-800">
            <div className="flex items-center gap-1 text-[10px] text-slate-400">
              {veiculo.tipo_fonte_rastreamento === 'obd_bluetooth' ? (
                <Bluetooth className="w-3 h-3 text-blue-400" />
              ) : (
                <Smartphone className="w-3 h-3 text-sky-400" />
              )}
              <span className="text-slate-300 font-medium">Turno:</span>
            </div>
            <div className="flex items-center gap-1">
              {onAssumirTurno && (
                <button
                  onClick={() => onAssumirTurno(veiculo.id)}
                  className="px-2 py-0.5 text-[9px] font-bold text-sky-300 hover:text-white bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/30 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                >
                  <Play className="w-2.5 h-2.5 fill-current" />
                  <span>Assumir</span>
                </button>
              )}
              {onInjetarPontoTeste && (
                <button
                  onClick={() => onInjetarPontoTeste(veiculo.id)}
                  title="Injeta coordenada teste no dispositivo para validação offline e sincronização com Supabase"
                  className="px-1.5 py-0.5 text-[9px] font-semibold text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700 cursor-pointer"
                >
                  + Ponto
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Botão de Liberação Administrativa Exclusivo Superadmin / Gestor */}
      {isGestor && (veiculo.status_operacional === 'em_transito' || veiculo.status_operacional === 'parado_ligado' || !!veiculo.motorista_ativo_id || !!veiculo.motorista_id) && (
        <div className="pt-1">
          <button
            type="button"
            onClick={handleForcarLiberacaoAdmin}
            disabled={liberandoForcado}
            className="w-full py-1 px-2 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/40 text-rose-300 hover:text-white text-[9px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-sm disabled:opacity-50"
            title="Encerra forçadamente qualquer sessão ativa deste veículo liberando-o no CCO"
          >
            <AlertTriangle className="w-3 h-3 text-rose-400" />
            <span>{liberandoForcado ? 'Liberando Viatura...' : '🚨 Forçar Liberação de Viatura (Admin)'}</span>
          </button>
        </div>
      )}

      {/* Lightbox / Zoom Modal com Detalhes Ampliados */}
      {lightbox && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-fadeIn"
          onClick={() => setLightbox(null)}
        >
          <div 
            className="bg-slate-900 border border-slate-700/80 rounded-3xl p-6 max-w-sm w-full shadow-2xl relative space-y-4 animate-scaleUp"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                {lightbox.tipo === 'condutor' ? (
                  <>
                    <UserCheck className="w-4 h-4 text-emerald-400" />
                    <span>Ficha do Condutor</span>
                  </>
                ) : (
                  <>
                    <Truck className="w-4 h-4 text-sky-400" />
                    <span>Ficha da Viatura</span>
                  </>
                )}
              </span>
              <button
                onClick={() => setLightbox(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {lightbox.tipo === 'condutor' ? (
              <div className="space-y-4">
                <div className="flex justify-center">
                  {condutorFoto ? (
                    <img
                      src={condutorFoto}
                      alt={condutorNome}
                      className="w-40 h-40 rounded-full object-cover border-4 border-emerald-400/90 shadow-2xl shadow-emerald-500/20"
                    />
                  ) : (
                    <div className="w-40 h-40 rounded-full bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-500 border-4 border-emerald-400/80 flex flex-col items-center justify-center text-white shadow-2xl shadow-emerald-500/25 select-none">
                      <span className="text-4xl font-black tracking-wider">
                        {obterIniciais(veiculo.motorista_ativo_nome || motoristaAtivo?.nome || condutorNome)}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-100/90 mt-1">Foto não cadastrada</span>
                    </div>
                  )}
                </div>

                <div className="bg-slate-950/80 rounded-2xl p-4 border border-slate-800 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Nome:</span>
                    <span className="font-bold text-white text-right">{motoristaAtivo?.nome || condutorNome}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">CPF:</span>
                    <span className="font-mono text-slate-200">{motoristaAtivo?.cpf || 'Não informado'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">CNH:</span>
                    <span className="font-mono text-slate-200">
                      {motoristaAtivo?.cnh_numero ? `${motoristaAtivo.cnh_numero} (Cat. ${motoristaAtivo.cnh_categoria || 'D'})` : 'Não informada'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Lotação / Órgão:</span>
                    <span className="font-semibold text-sky-400 text-right">
                      {motoristaAtivo?.departamento_sigla || motoristaAtivo?.departamento_nome || veiculo.departamento?.sigla || 'Frota Geral'}
                    </span>
                  </div>
                  {motoristaAtivo?.telefone && (
                    <div className="flex justify-between">
                      <span className="text-slate-400">Telefone:</span>
                      <span className="font-mono text-slate-200">{motoristaAtivo.telefone}</span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex justify-center">
                  {veiculo.foto_url ? (
                    <img
                      src={veiculo.foto_url}
                      alt={veiculo.modelo}
                      className="w-full h-44 rounded-2xl object-cover border-2 border-sky-400 shadow-2xl shadow-sky-500/20"
                    />
                  ) : (
                    <div className="w-full h-44 rounded-2xl bg-slate-950 border-2 border-dashed border-slate-800 flex flex-col items-center justify-center text-slate-500">
                      <Truck className="w-16 h-16 mb-2 text-slate-600" />
                      <span className="text-xs">Foto da viatura não cadastrada</span>
                    </div>
                  )}
                </div>

                <div className="bg-slate-950/80 rounded-2xl p-4 border border-slate-800 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Placa:</span>
                    <span className="font-mono font-bold text-white text-sm">{veiculo.placa}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Modelo / Marca:</span>
                    <span className="font-semibold text-slate-200">{veiculo.marca} {veiculo.modelo} ({veiculo.ano})</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Chassi:</span>
                    <span className="font-mono text-slate-200">{veiculo.chassi || 'Não informado'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Órgão / Secretaria:</span>
                    <span className="font-semibold text-sky-400">
                      {veiculo.departamento?.nome || (veiculo.numero_patrimonio ? `Patrimônio: ${veiculo.numero_patrimonio}` : 'Geral')}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Combustível:</span>
                    <span className="text-slate-200">{veiculo.tipo_combustivel}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
