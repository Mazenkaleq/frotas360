import React, { useState, useEffect } from 'react';
import { 
  Truck, 
  Cpu, 
  UserCheck, 
  X, 
  CheckCircle2, 
  AlertCircle, 
  Landmark, 
  Radio, 
  Smartphone, 
  Plus,
  ShieldCheck,
  Camera,
  Upload,
  Trash2
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { supabaseApi } from '../services/supabaseApi';
import { gpsTrackerService } from '../services/gpsTrackerService';
import { isMacBluetoothValido, normalizarMacBluetooth } from '../services/obdBluetoothService';
import { compressImage } from '../utils/imageCompressor';
import { 
  Veiculo, 
  DispositivoRastreador, 
  ProtocoloRastreador, 
  UnidadeDepartamento, 
  Motorista,
  TipoFonteRastreamento
} from '../types';

interface CadastrarVeiculoModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (veiculo: Veiculo) => void;
  veiculoParaEditar?: Veiculo | null;
}

export const CadastrarVeiculoModal: React.FC<CadastrarVeiculoModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  veiculoParaEditar
}) => {
  const { tenantAtual, tenantAtivoId, inicializar } = useStore();
  const tipoConta = tenantAtual?.tipo_conta || 'governo';
  const targetTid = tenantAtual?.id || tenantAtivoId;

  // Dados auxiliares carregados do Supabase
  const [departamentos, setDepartamentos] = useState<UnidadeDepartamento[]>([]);
  const [motoristas, setMotoristas] = useState<Motorista[]>([]);

  // Bloco 1: Identificação do Veículo
  const [placa, setPlaca] = useState('');
  const [marca, setMarca] = useState('');
  const [modelo, setModelo] = useState('');
  const [ano, setAno] = useState<number>(2024);
  const [cor, setCor] = useState('Branco');
  const [tipoCombustivel, setTipoCombustivel] = useState('Diesel S10');
  const [consumoMedioKml, setConsumoMedioKml] = useState<number>(12.0);
  const [precoCombustivelAtual, setPrecoCombustivelAtual] = useState<number>(5.89);
  const [numeroPatrimonio, setNumeroPatrimonio] = useState('');
  const [departamentoId, setDepartamentoId] = useState('');

  // Bloco 2: Fonte de Rastreamento (Celular GPS / OBD2 Bluetooth / OBD2 4G / Híbrido)
  const [incluirRastreador, setIncluirRastreador] = useState(true);
  const [tipoFonte, setTipoFonte] = useState<TipoFonteRastreamento>('celular');
  const [nomeBluetooth, setNomeBluetooth] = useState('OBDII');
  const [obdMacBluetooth, setObdMacBluetooth] = useState('');
  const [usoCompartilhado, setUsoCompartilhado] = useState(true);
  const [deviceUuid, setDeviceUuid] = useState(() => `DEV-${Math.random().toString(36).substring(2, 8).toUpperCase()}`);
  const [imei, setImei] = useState('');
  const [modeloHardware, setModeloHardware] = useState('Teltonika FMB920 4G');
  const [operadoraChip, setOperadoraChip] = useState('Vivo M2M 4G LTE');
  const [protocolo, setProtocolo] = useState<ProtocoloRastreador>('teltonika');
  const [velocidadeMinima, setVelocidadeMinima] = useState<number>(3.0);
  const [fotoUrl, setFotoUrl] = useState('');

  // Bloco 3: Vínculo do Motorista
  const [motoristaId, setMotoristaId] = useState('');

  // Estados de feedback
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  // Preenchimento automático ao editar veículo
  useEffect(() => {
    if (isOpen) {
      if (veiculoParaEditar) {
        setPlaca(veiculoParaEditar.placa || '');
        setMarca(veiculoParaEditar.marca || '');
        setModelo(veiculoParaEditar.modelo || '');
        setAno(Number(veiculoParaEditar.ano) || 2024);
        setCor(veiculoParaEditar.cor || 'Branco');
        setTipoCombustivel(veiculoParaEditar.tipo_combustivel || 'Diesel S10');
        setConsumoMedioKml(Number(veiculoParaEditar.consumo_medio_kml) > 0 ? Number(veiculoParaEditar.consumo_medio_kml) : 12.0);
        setPrecoCombustivelAtual(Number(veiculoParaEditar.preco_combustivel_atual) > 0 ? Number(veiculoParaEditar.preco_combustivel_atual) : 5.89);
        setNumeroPatrimonio(veiculoParaEditar.numero_patrimonio || '');
        setDepartamentoId(veiculoParaEditar.departamento_id ? String(veiculoParaEditar.departamento_id) : '');
        setMotoristaId(veiculoParaEditar.motorista_id ? String(veiculoParaEditar.motorista_id) : '');
        setTipoFonte((veiculoParaEditar.tipo_fonte_rastreamento as TipoFonteRastreamento) || 'celular');
        setNomeBluetooth(veiculoParaEditar.bluetooth_nome_dispositivo || veiculoParaEditar.nome_bluetooth || 'OBDII');
        setObdMacBluetooth(
          normalizarMacBluetooth(
            veiculoParaEditar.obd_mac_bluetooth ||
              veiculoParaEditar.bluetooth_mac_dispositivo ||
              veiculoParaEditar.dispositivo?.mac_bluetooth ||
              veiculoParaEditar.dispositivo?.identificador_hardware ||
              veiculoParaEditar.dispositivo?.imei
          )
        );
        setUsoCompartilhado(
          veiculoParaEditar.viatura_compartilhada === 1 ||
          veiculoParaEditar.viatura_compartilhada === true ||
          veiculoParaEditar.uso_compartilhado === 1 ||
          veiculoParaEditar.uso_compartilhado === true
        );
        setVelocidadeMinima(veiculoParaEditar.velocidade_minima_corte ?? veiculoParaEditar.velocidade_minima_rastreio ?? 3.0);
        setFotoUrl(veiculoParaEditar.foto_url || '');
        setImei(veiculoParaEditar.dispositivo?.imei || '');
        setModeloHardware(veiculoParaEditar.dispositivo?.modelo_hardware || 'Teltonika FMB920 4G');
        setOperadoraChip(veiculoParaEditar.dispositivo?.operadora || 'Vivo M2M 4G LTE');
        setProtocolo((veiculoParaEditar.dispositivo?.protocolo as any) || 'teltonika');
        setIncluirRastreador(true);
      } else {
        setPlaca('');
        setMarca('');
        setModelo('');
        setAno(2024);
        setCor('Branco');
        setTipoCombustivel('Diesel S10');
        setConsumoMedioKml(12.0);
        setPrecoCombustivelAtual(5.89);
        setNumeroPatrimonio('');
        setDepartamentoId('');
        setMotoristaId('');
        setTipoFonte('celular');
        setNomeBluetooth('OBDII');
        setObdMacBluetooth('');
        setUsoCompartilhado(true);
        setVelocidadeMinima(3.0);
        setFotoUrl('');
        setImei('');
        setIncluirRastreador(true);
      }
    }
  }, [isOpen, veiculoParaEditar]);

  useEffect(() => {
    if (isOpen) {
      async function carregarAuxiliares() {
        if (!targetTid) return;
        const [deps, mots] = await Promise.all([
          supabaseApi.getDepartamentos(targetTid),
          supabaseApi.getMotoristas(targetTid)
        ]);
        setDepartamentos(deps || []);
        setMotoristas(mots || []);
      }
      carregarAuxiliares();
    }
  }, [isOpen, targetTid]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setSucesso(null);

    if (!targetTid) {
      setErro('Erro de isolamento: Nenhuma entidade/tenant selecionada.');
      return;
    }

    if (!placa.trim() || !modelo.trim()) {
      setErro('Preencha os campos obrigatórios do veículo (Placa e Modelo).');
      return;
    }

    if (incluirRastreador) {
      if ((tipoFonte === 'obd2' || tipoFonte === 'hibrido') && !imei.trim()) {
        setErro('Informe o IMEI do dispositivo rastreador OBD2 4G.');
        return;
      }
      if (tipoFonte === 'obd_bluetooth' && obdMacBluetooth.trim() && !isMacBluetoothValido(obdMacBluetooth)) {
        setErro('Endereço MAC Bluetooth inválido. Use o formato XX:XX:XX:XX:XX:XX (ex.: 00:1D:A5:68:98:8B).');
        return;
      }
    }

    try {
      setSalvando(true);

      const tipoFonteFinal = tipoFonte;
      const macNormalizado = tipoFonteFinal === 'obd_bluetooth' ? (normalizarMacBluetooth(obdMacBluetooth) || null) : null;
      const veiculoPayload: Partial<Veiculo> = {
        tenant_id: targetTid,
        dispositivo_id: veiculoParaEditar?.dispositivo_id || undefined,
        placa: placa.toUpperCase().trim(),
        marca: marca.trim() || 'Genérica',
        modelo: modelo.trim(),
        ano: Number(ano) || 2024,
        cor: cor.trim() || 'Branco',
        tipo_combustivel: tipoCombustivel,
        consumo_medio_kml: Number(consumoMedioKml) > 0 ? Number(consumoMedioKml) : 12.0,
        preco_combustivel_atual: Number(precoCombustivelAtual) > 0 ? Number(precoCombustivelAtual) : 5.89,
        numero_patrimonio: tipoConta === 'governo' ? numeroPatrimonio.trim() || null : null,
        departamento_id: tipoConta !== 'particular' ? departamentoId || null : null,
        motorista_id: tipoConta !== 'particular' ? motoristaId || null : null,
        status: 'ativo',
        status_operacional: veiculoParaEditar?.status_operacional || 'desligado',
        tipo_fonte_rastreamento: tipoFonteFinal,
        fonte_dado: tipoFonteFinal === 'obd_bluetooth' ? 'obd_bluetooth' : (tipoFonteFinal === 'celular' ? 'celular' : 'obd2'),
        precisao_gps: tipoFonteFinal === 'celular' ? 5 : (tipoFonteFinal === 'obd_bluetooth' ? 4 : 2),
        capturado_em: new Date().toISOString(),
        ultima_velocidade: veiculoParaEditar?.ultima_velocidade || 0,
        ultima_temperatura_motor: 84.0,
        ultima_tensao_bateria: 14.2,
        odometro_km: veiculoParaEditar?.odometro_km || 0,
        nome_bluetooth: tipoFonteFinal === 'obd_bluetooth' ? (nomeBluetooth.trim() || 'OBDII') : null,
        bluetooth_nome_dispositivo: tipoFonteFinal === 'obd_bluetooth' ? (nomeBluetooth.trim() || 'OBDII') : null,
        obd_mac_bluetooth: macNormalizado,
        bluetooth_mac_dispositivo: macNormalizado,
        uso_compartilhado: usoCompartilhado ? 1 : 0,
        viatura_compartilhada: usoCompartilhado ? 1 : 0,
        velocidade_minima_rastreio: Number(velocidadeMinima) || 3.0,
        velocidade_minima_corte: Number(velocidadeMinima) || 3.0,
        foto_url: fotoUrl || undefined
      };

      const dispositivoPayload: Partial<DispositivoRastreador> | undefined = incluirRastreador ? {
        id:
          veiculoParaEditar?.dispositivo_id && String(veiculoParaEditar.dispositivo_id) !== 'celular'
            ? veiculoParaEditar.dispositivo_id
            : undefined,
        tenant_id: targetTid,
        tipo_fonte: tipoFonteFinal,
        nome_bluetooth: tipoFonteFinal === 'obd_bluetooth' ? (nomeBluetooth.trim() || 'OBDII') : undefined,
        mac_bluetooth: macNormalizado,
        identificador_hardware: tipoFonteFinal === 'obd_bluetooth' ? macNormalizado : undefined,
        device_uuid: tipoFonteFinal === 'celular' || tipoFonteFinal === 'obd_bluetooth' ? undefined : deviceUuid.trim(),
        imei: tipoFonteFinal === 'obd_bluetooth' || tipoFonteFinal === 'celular'
          ? undefined
          : imei.trim(),
        modelo_hardware: tipoFonteFinal === 'obd_bluetooth'
          ? `OBD2 Bluetooth ELM327 (${nomeBluetooth.trim() || 'OBDII'})`
          : (tipoFonteFinal === 'celular' ? 'Celular GPS (PWA Compartilhado)' : modeloHardware),
        operadora: tipoFonteFinal === 'obd_bluetooth'
          ? 'Bluetooth BLE / Smartphone'
          : (tipoFonteFinal === 'celular' ? 'Dados Móveis Smartphone' : operadoraChip),
        protocolo: (tipoFonteFinal === 'celular' || tipoFonteFinal === 'obd_bluetooth') ? 'pwa_gps' : protocolo,
        porta_servidor: (tipoFonteFinal === 'celular' || tipoFonteFinal === 'obd_bluetooth') ? 443 : (protocolo === 'teltonika' ? 5027 : protocolo === 'gt06' ? 5023 : 5011)
      } : undefined;

      if (veiculoParaEditar) {
        await supabaseApi.editarVeiculo(veiculoParaEditar.id, veiculoPayload, dispositivoPayload);
        await inicializar();
        setSucesso("Viatura atualizada com sucesso!");
        if (onSuccess) {
          onSuccess({ ...veiculoParaEditar, ...veiculoPayload, foto_url: fotoUrl || undefined } as Veiculo);
        }
        setTimeout(() => {
          onClose();
        }, 1000);
        return;
      }

      const resultado = await supabaseApi.cadastrarVeiculoComRastreador(veiculoPayload, dispositivoPayload);
      await inicializar();

      const tipoNome = tipoFonte === 'celular' 
        ? 'Celular GPS (Compartilhado)' 
        : tipoFonte === 'obd_bluetooth' 
        ? 'OBD2 Bluetooth (ELM327) + Celular' 
        : tipoFonte === 'hibrido' 
        ? 'Híbrido (OBD2 4G + Celular)' 
        : 'Rastreador OBD2 4G Nativo';

      setSucesso(`Veículo ${resultado.veiculo.placa} integrado com sucesso na modalidade ${tipoNome}!`);

      if (onSuccess) {
        onSuccess(resultado.veiculo);
      }

      setTimeout(() => {
        onClose();
      }, 1500);

    } catch (err: any) {
      console.error('Erro ao cadastrar veículo com rastreador:', err);
      setErro('Falha ao gravar no Supabase. Verifique a conexão e tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 sm:p-6 overflow-hidden">
      <div className="bg-slate-900 border border-slate-700/80 rounded-3xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-scaleUp">
        {/* Header do Assistente (Fixo no topo) */}
        <div className="flex items-center justify-between p-5 sm:p-6 border-b border-slate-800 bg-slate-950/90 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-brand-primary/10 border border-brand-primary/30 text-brand-primary">
              <Truck className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white tracking-tight">
                {veiculoParaEditar
                  ? `Editar Viatura: ${veiculoParaEditar.placa}`
                  : tipoConta === 'governo'
                  ? 'Assistente de Viatura Oficial & Rastreador 4G'
                  : tipoConta === 'particular'
                  ? 'Cadastrar Meu Veículo & Rastreador'
                  : 'Assistente Unificado de Veículo & Rastreador'}
              </h2>
              <p className="text-xs text-slate-400">
                {veiculoParaEditar
                  ? 'Atualize os dados cadastrais, secretaria e modalidade de rastreamento no Supabase'
                  : 'Cadastro integrado no Supabase com vínculo direto de hardware OBD2 e condutor'}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-2 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Formulário com Scroll Interno e Rodapé Fixo */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          {/* Toasts / Feedback */}
          {sucesso && (
            <div className="mx-6 mt-4 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-emerald-400 text-xs flex items-center gap-2.5 animate-fadeIn flex-shrink-0">
              <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
              <span className="font-semibold">{sucesso}</span>
            </div>
          )}

          {erro && (
            <div className="mx-6 mt-4 p-4 bg-rose-500/10 border border-rose-500/30 rounded-2xl text-rose-400 text-xs flex items-center gap-2.5 animate-fadeIn flex-shrink-0">
              <AlertCircle className="w-5 h-5 flex-shrink-0" />
              <span>{erro}</span>
            </div>
          )}

          {/* Área com Scroll Vertical dos Blocos de Cadastro */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
            {/* BLOCO 1: Identificação do Veículo */}
            <div className="bg-slate-950/70 p-5 rounded-2xl border border-slate-800/80 space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-800/80 text-xs font-bold text-white uppercase tracking-wider">
                <Truck className="w-4 h-4 text-sky-400" />
                <span>Bloco 1: Identificação do Veículo / Viatura</span>
              </div>

            {/* Upload de Foto da Viatura com Pré-visualização Retangular */}
            <div className="flex flex-col sm:flex-row items-center gap-4 p-4 bg-slate-900/80 rounded-2xl border border-slate-800 shadow-inner">
              <div className="relative group flex-shrink-0">
                {fotoUrl ? (
                  <img
                    src={fotoUrl}
                    alt="Foto da Viatura"
                    className="w-28 h-20 sm:w-32 sm:h-22 rounded-xl object-cover border-2 border-sky-400 shadow-lg shadow-sky-500/10"
                  />
                ) : (
                  <div className="w-28 h-20 sm:w-32 sm:h-22 rounded-xl bg-slate-950 border-2 border-dashed border-slate-700 flex flex-col items-center justify-center text-slate-400">
                    <Truck className="w-7 h-7 text-slate-500 mb-1" />
                    <span className="text-[9px] font-semibold text-slate-500">Sem Foto</span>
                  </div>
                )}
              </div>

              <div className="flex-1 text-center sm:text-left space-y-2">
                <div className="flex items-center gap-2 justify-center sm:justify-start flex-wrap">
                  <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-sky-500/15 hover:bg-sky-500/25 text-sky-400 hover:text-sky-300 text-xs font-semibold rounded-xl border border-sky-500/30 cursor-pointer transition-all shadow-sm">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{fotoUrl ? 'Trocar Foto' : 'Carregar Foto da Viatura'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          try {
                            const compressed = await compressImage(file, { maxWidth: 240, maxHeight: 240, quality: 0.75 });
                            setFotoUrl(compressed);
                          } catch (err: any) {
                            setErro('Falha ao processar imagem: ' + (err.message || 'Arquivo inválido'));
                          }
                        }
                      }}
                    />
                  </label>

                  {fotoUrl && (
                    <button
                      type="button"
                      onClick={() => setFotoUrl('')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 text-xs font-semibold rounded-xl border border-rose-500/20 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remover</span>
                    </button>
                  )}
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Foto frontal ou lateral da viatura. Compressão automática <span className="text-sky-400 font-semibold">WebP 240x240</span> ultraleve (8-15 KB) para exibição instantânea no painel CCO.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Placa do Veículo *
                </label>
                <input
                  type="text"
                  required
                  value={placa}
                  onChange={e => setPlaca(e.target.value)}
                  placeholder="Ex: BRA-1A23"
                  className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs font-mono font-bold text-white uppercase placeholder-slate-600 focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Marca / Fabricante *
                </label>
                <input
                  type="text"
                  required
                  value={marca}
                  onChange={e => setMarca(e.target.value)}
                  placeholder="Ex: Toyota, Mercedes-Benz"
                  className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Modelo / Versão *
                </label>
                <input
                  type="text"
                  required
                  value={modelo}
                  onChange={e => setModelo(e.target.value)}
                  placeholder="Ex: Hilux 4x4, Sprinter"
                  className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Ano de Fabricação
                </label>
                <input
                  type="number"
                  value={ano}
                  onChange={e => setAno(Number(e.target.value))}
                  className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Cor Predominante
                </label>
                <input
                  type="text"
                  value={cor}
                  onChange={e => setCor(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Tipo de Combustível
                </label>
                <select
                  value={tipoCombustivel}
                  onChange={e => setTipoCombustivel(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                >
                  <option value="Diesel S10">Diesel S10</option>
                  <option value="Diesel S10 / Arla 32">Diesel S10 / Arla 32</option>
                  <option value="Gasolina / Flex">Gasolina / Flex</option>
                  <option value="Gasolina">Gasolina</option>
                  <option value="Etanol">Etanol</option>
                  <option value="GNV">GNV</option>
                  <option value="Elétrico 100%">Elétrico 100%</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-cyan-400 uppercase mb-1">
                  ⛽ Consumo Médio (km/L)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={consumoMedioKml}
                  onChange={e => setConsumoMedioKml(Number(e.target.value))}
                  placeholder="Ex: 12.0"
                  className="w-full px-3.5 py-2 bg-slate-900 border border-cyan-500/40 rounded-xl text-xs font-mono font-bold text-cyan-200 placeholder-slate-600 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-yellow-400 uppercase mb-1">
                  💰 Preço Combustível (R$/L)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={precoCombustivelAtual}
                  onChange={e => setPrecoCombustivelAtual(Number(e.target.value))}
                  placeholder="Ex: 5.89"
                  className="w-full px-3.5 py-2 bg-slate-900 border border-yellow-500/40 rounded-xl text-xs font-mono font-bold text-yellow-200 placeholder-slate-600 focus:outline-none focus:border-yellow-400"
                />
              </div>

              {/* Se Governo: N.º Patrimônio */}
              {tipoConta === 'governo' && (
                <div>
                  <label className="block text-[11px] font-semibold text-amber-300 uppercase mb-1">
                    🏛️ N.º de Patrimônio (Tombamento)
                  </label>
                  <input
                    type="text"
                    value={numeroPatrimonio}
                    onChange={e => setNumeroPatrimonio(e.target.value)}
                    placeholder="Ex: PAT-2024-GCM-041"
                    className="w-full px-3.5 py-2 bg-slate-900 border border-amber-500/40 rounded-xl text-xs font-mono font-bold text-amber-200 placeholder-slate-600 focus:outline-none focus:border-amber-400"
                  />
                </div>
              )}

              {/* Se Governo ou Empresa: Secretaria / Departamento */}
              {tipoConta !== 'particular' && (
                <div className={tipoConta === 'governo' ? 'sm:col-span-2' : 'sm:col-span-3'}>
                  <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                    {tipoConta === 'governo' ? 'Secretaria Municipal / Órgão Alocado' : 'Filial / Centro de Custo'}
                  </label>
                  <select
                    value={departamentoId}
                    onChange={e => setDepartamentoId(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary cursor-pointer"
                  >
                    <option value="">Selecione o setor...</option>
                    {departamentos.map(dep => (
                      <option key={dep.id} value={dep.id}>
                        {dep.sigla} — {dep.nome}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* BLOCO 2: Fonte de Rastreamento (Celular GPS / OBD2 / Híbrido) */}
          <div className="bg-slate-950/70 p-5 rounded-2xl border border-slate-800/80 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
              <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
                <Cpu className="w-4 h-4 text-amber-400" />
                <span>Bloco 2: Fonte de Rastreamento & Hardware</span>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={incluirRastreador}
                  onChange={e => setIncluirRastreador(e.target.checked)}
                  className="rounded border-slate-700 text-brand-primary focus:ring-0"
                />
                <span>Habilitar rastreamento</span>
              </label>
            </div>

            {incluirRastreador && (
              <div className="space-y-4">
                {/* Seletor Segmentado das 4 Fontes de Rastreamento */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-2">
                    Selecione a Modalidade de Rastreamento & Hardware:
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {/* Opção A: Celular (GPS) */}
                    <button
                      type="button"
                      onClick={() => setTipoFonte('celular')}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        tipoFonte === 'celular'
                          ? 'bg-sky-500/15 border-sky-500 text-white shadow-lg shadow-sky-500/10'
                          : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <Smartphone className="w-4 h-4 text-sky-400 flex-shrink-0" />
                        <span className="text-xs font-bold text-white">A) Celular (GPS)</span>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-tight">
                        Rastreamento via smartphone dos servidores/condutores sem travas ou custos de hardware.
                      </p>
                    </button>

                    {/* Opção B: OBD2 Bluetooth (ELM327) + Celular */}
                    <button
                      type="button"
                      onClick={() => setTipoFonte('obd_bluetooth')}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        tipoFonte === 'obd_bluetooth'
                          ? 'bg-indigo-500/15 border-indigo-500 text-white shadow-lg shadow-indigo-500/10'
                          : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <Radio className="w-4 h-4 text-indigo-400 flex-shrink-0" />
                        <span className="text-xs font-bold text-white">B) OBD2 Bluetooth (ELM327)</span>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-tight">
                        Leitor ELM327 Bluetooth acoplado à porta OBD2 + aplicativo móvel do condutor.
                      </p>
                    </button>

                    {/* Opção C: Rastreador OBD2 4G Nativo */}
                    <button
                      type="button"
                      onClick={() => setTipoFonte('obd2')}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        tipoFonte === 'obd2'
                          ? 'bg-amber-500/15 border-amber-500 text-white shadow-lg shadow-amber-500/10'
                          : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <Cpu className="w-4 h-4 text-amber-400 flex-shrink-0" />
                        <span className="text-xs font-bold text-white">C) Rastreador OBD2 4G</span>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-tight">
                        Hardware embarcado 4G nativo com chip M2M e transmissão contínua para o CCO.
                      </p>
                    </button>

                    {/* Opção D: Híbrido Automático */}
                    <button
                      type="button"
                      onClick={() => setTipoFonte('hibrido')}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        tipoFonte === 'hibrido'
                          ? 'bg-emerald-500/15 border-emerald-500 text-white shadow-lg shadow-emerald-500/10'
                          : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <ShieldCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                        <span className="text-xs font-bold text-white">D) Híbrido Automático</span>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-tight">
                        OBD2 4G primário com contingência automática pelo celular dos condutores se a rede cair.
                      </p>
                    </button>
                  </div>
                </div>

                {/* Painel do Modo Celular (A) */}
                {tipoFonte === 'celular' && (
                  <div className="p-4 bg-sky-950/30 border border-sky-500/30 rounded-2xl space-y-3 animate-fadeIn">
                    <div className="flex items-center gap-2 text-xs font-bold text-sky-300">
                      <Smartphone className="w-4 h-4 text-sky-400" />
                      <span>Rastreamento Flexível por Celular (Sem Device UUID Fixo)</span>
                    </div>

                    <label className="flex items-start gap-2.5 p-2.5 bg-slate-900/80 border border-sky-500/20 rounded-xl cursor-pointer">
                      <input
                        type="checkbox"
                        checked={usoCompartilhado}
                        onChange={e => setUsoCompartilhado(e.target.checked)}
                        className="mt-0.5 rounded border-sky-400 text-sky-500 focus:ring-0"
                      />
                      <div>
                        <span className="text-xs font-bold text-white block">
                          Viatura de Uso Compartilhado (Permite que qualquer servidor autorizado assuma a condução pelo celular)
                        </span>
                        <span className="text-[11px] text-slate-400 block mt-0.5">
                          Não amarra um aparelho fixo ao carro. O condutor que estiver no turno faz check-in no app ("Assumir Viatura") e o sistema passa a rastrear a viatura pelo seu smartphone.
                        </span>
                      </div>
                    </label>

                    <p className="text-[11px] text-sky-300/80">
                      💡 <strong>Tolerância Offline:</strong> O celular armazena os pontos em fila local mesmo em áreas rurais ou sem sinal e sincroniza tudo com o Supabase assim que a conexão retornar.
                    </p>
                  </div>
                )}

                {/* Painel do Modo OBD2 Bluetooth (B) */}
                {tipoFonte === 'obd_bluetooth' && (
                  <div className="p-4 bg-indigo-950/30 border border-indigo-500/30 rounded-2xl space-y-3 animate-fadeIn">
                    <div className="flex items-center gap-2 text-xs font-bold text-indigo-300">
                      <Radio className="w-4 h-4 text-indigo-400" />
                      <span>Integração OBD2 Bluetooth (ELM327) + GPS do Smartphone</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                          Apelido / Nome Bluetooth (ex: OBDII, ELM327) *
                        </label>
                        <input
                          type="text"
                          required
                          value={nomeBluetooth}
                          onChange={e => setNomeBluetooth(e.target.value)}
                          placeholder="Ex: OBDII"
                          className="w-full px-3.5 py-2 bg-slate-900 border border-indigo-500/40 rounded-xl text-xs font-mono font-bold text-indigo-200 focus:outline-none focus:border-indigo-400"
                        />
                        <span className="text-[10px] text-slate-400 block mt-1">
                          Nome exibido na busca Bluetooth do celular.
                        </span>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-indigo-300 uppercase mb-1">
                          Endereço MAC OBD2 Bluetooth (ELM327)
                        </label>
                        <input
                          type="text"
                          value={obdMacBluetooth}
                          onChange={e => setObdMacBluetooth(e.target.value.toUpperCase())}
                          onBlur={() => {
                            const norm = normalizarMacBluetooth(obdMacBluetooth);
                            if (norm) setObdMacBluetooth(norm);
                          }}
                          placeholder="Ex: 00:1D:A5:68:98:8B"
                          maxLength={17}
                          className="w-full px-3.5 py-2 bg-slate-900 border border-indigo-400/50 rounded-xl text-xs font-mono font-bold text-cyan-200 uppercase placeholder-slate-600 focus:outline-none focus:border-cyan-400"
                        />
                        <span className="text-[10px] text-slate-400 block mt-1">
                          Vínculo único por MAC para reconhecer esta viatura automaticamente ao aproximar.
                        </span>
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 p-2.5 bg-slate-900/80 border border-indigo-500/20 rounded-xl cursor-pointer">
                      <input
                        type="checkbox"
                        checked={usoCompartilhado}
                        onChange={e => setUsoCompartilhado(e.target.checked)}
                        className="mt-0.5 rounded border-indigo-400 text-indigo-500 focus:ring-0"
                      />
                      <div>
                        <span className="text-xs font-bold text-white block">
                          Viatura de Uso Compartilhado (Permite que qualquer servidor conecte seu celular ao OBD2)
                        </span>
                        <span className="text-[11px] text-slate-400 block mt-0.5">
                          Qualquer motorista que assumir o carro poderá parear seu próprio celular com este scanner ELM327 para transmitir RPM, temperatura e velocidade.
                        </span>
                      </div>
                    </label>

                    <p className="text-[11px] text-indigo-300/80">
                      🔵 <strong>Como Funciona:</strong> Ao assumir a viatura, o condutor autoriza a conexão Bluetooth no celular. O aplicativo lê os dados da ECU via ELM327 e combina com o GPS do smartphone para telemetria completa.
                    </p>
                  </div>
                )}

                {/* Campos de Hardware OBD2 (B e C) */}
                {(tipoFonte === 'obd2' || tipoFonte === 'hibrido') && (
                  <div className="space-y-3 animate-fadeIn">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                          IMEI do Rastreador OBD2 (15 dígitos) *
                        </label>
                        <input
                          type="text"
                          required
                          value={imei}
                          onChange={e => setImei(e.target.value)}
                          placeholder="Ex: 864923058192005"
                          className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs font-mono font-bold text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                          Modelo de Hardware / Protocolo
                        </label>
                        <select
                          value={modeloHardware}
                          onChange={e => {
                            setModeloHardware(e.target.value);
                            if (e.target.value.includes('Teltonika')) setProtocolo('teltonika');
                            else if (e.target.value.includes('SinoTrack') || e.target.value.includes('ST-902L')) setProtocolo('h02');
                            else if (e.target.value.includes('Suntech')) setProtocolo('suntech');
                            else if (e.target.value.includes('Queclink')) setProtocolo('queclink');
                            else if (e.target.value.includes('Coban')) setProtocolo('h02');
                            else setProtocolo('gt06');
                          }}
                          className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                        >
                          <option value="Teltonika FMB920 4G">Teltonika FMB920 4G (Teltonika)</option>
                          <option value="SinoTrack ST-902L (Protocolo H02)">SinoTrack ST-902L (Protocolo H02)</option>
                          <option value="Suntech ST310U LTE">Suntech ST310U LTE (Suntech)</option>
                          <option value="Coban TK303G / 4G">Coban TK303G / 4G (H02)</option>
                          <option value="Queclink GV300 OBD2">Queclink GV300 OBD2 (Queclink)</option>
                          <option value="Rastreador Genérico GT06">Rastreador Genérico GT06 (GT06)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                          Operadora do Chip SIM (M2M)
                        </label>
                        <select
                          value={operadoraChip}
                          onChange={e => setOperadoraChip(e.target.value)}
                          className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary"
                        >
                          <option value="Vivo M2M 4G LTE">Vivo M2M 4G LTE</option>
                          <option value="Claro IoT Multi-Carrier">Claro IoT Multi-Carrier</option>
                          <option value="TIM Corporate IoT">TIM Corporate IoT</option>
                          <option value="Vodafone Roaming Global">Vodafone Roaming Global</option>
                        </select>
                      </div>
                    </div>

                    {/* Checkbox de Uso Compartilhado para OBD2 4G e Híbrido */}
                    <label className="flex items-start gap-2.5 p-2.5 bg-slate-900/80 border border-emerald-500/20 rounded-xl cursor-pointer">
                      <input
                        type="checkbox"
                        checked={usoCompartilhado}
                        onChange={e => setUsoCompartilhado(e.target.checked)}
                        className="mt-0.5 rounded border-emerald-400 text-emerald-500 focus:ring-0"
                      />
                      <div>
                        <span className="text-xs font-bold text-white block">
                          Viatura de Uso Compartilhado (Rotas vinculadas à placa / escala)
                        </span>
                        <span className="text-[11px] text-slate-400 block mt-0.5">
                          Se desmarcada, as rotas transmitidas pelo hardware 4G serão atribuídas automaticamente ao <strong>Condutor Responsável Padrão</strong> (definido no Bloco 3). Se marcada, as rotas ficam vinculadas à placa e podem ser assumidas por escala ou check-in.
                        </span>
                      </div>
                    </label>

                    {/* Vínculo de Celular Contingência se Modo Híbrido */}
                    {tipoFonte === 'hibrido' && (
                      <div className="p-3 bg-emerald-950/30 border border-emerald-500/30 rounded-xl space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex-1">
                            <label className="block text-[11px] font-semibold text-emerald-300 uppercase mb-1">
                              Device UUID de Contingência (Celular do Condutor)
                            </label>
                            <input
                              type="text"
                              value={deviceUuid}
                              onChange={e => setDeviceUuid(e.target.value)}
                              placeholder="Ex: DEV-CONTINGENCIA-01"
                              className="w-full px-3 py-1.5 bg-slate-900 border border-emerald-500/40 rounded-xl text-xs font-mono font-bold text-emerald-200 focus:outline-none focus:border-emerald-400"
                            />
                          </div>
                          <div className="sm:pt-4">
                            <button
                              type="button"
                              onClick={() => setDeviceUuid(`DEV-${Math.random().toString(36).substring(2, 8).toUpperCase()}`)}
                              className="px-2.5 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[11px] font-bold rounded-xl border border-emerald-500/30 cursor-pointer"
                            >
                              Gerar UUID
                            </button>
                          </div>
                        </div>
                        <p className="text-[11px] text-emerald-300/80">
                          🛡️ <strong>Regra de Failover:</strong> O CCO prioriza telemetria OBD2. Se a viatura passar mais de 5 minutos sem comunicação 4G, o sistema passa a aceitar pontos GPS do smartphone deste condutor.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Parâmetro Dinâmico de Velocidade Mínima para Registro de Rota */}
                <div className="p-4 bg-slate-900/90 border border-slate-700/80 rounded-2xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-[11px] font-semibold text-slate-200 uppercase">
                      Velocidade Mínima para Registro de Rota (km/h) *
                    </label>
                    <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                      {velocidadeMinima.toFixed(1)} km/h
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="50.0"
                      value={velocidadeMinima}
                      onChange={e => setVelocidadeMinima(Number(e.target.value) || 3.0)}
                      className="w-32 px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-cyan-400"
                    />
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setVelocidadeMinima(1.5)}
                        className={`px-2.5 py-1 text-[11px] rounded-lg border transition cursor-pointer ${
                          velocidadeMinima === 1.5
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50 font-bold'
                            : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                        }`}
                      >
                        🚶 Teste a Pé (1.5 km/h)
                      </button>
                      <button
                        type="button"
                        onClick={() => setVelocidadeMinima(3.0)}
                        className={`px-2.5 py-1 text-[11px] rounded-lg border transition cursor-pointer ${
                          velocidadeMinima === 3.0
                            ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50 font-bold'
                            : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                        }`}
                      >
                        ⚡ Padrão (3.0 km/h)
                      </button>
                      <button
                        type="button"
                        onClick={() => setVelocidadeMinima(5.0)}
                        className={`px-2.5 py-1 text-[11px] rounded-lg border transition cursor-pointer ${
                          velocidadeMinima === 5.0
                            ? 'bg-blue-500/20 text-blue-300 border-blue-500/50 font-bold'
                            : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                        }`}
                      >
                        🚗 Veículo (5.0 km/h)
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Valores baixos (ex: 1.0 a 2.0 km/h) permitem testes a pé. Para operação real de veículos, utilize entre 4.0 e 8.0 km/h para filtrar oscilações do GPS.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* BLOCO 3: Vínculo do Motorista Padrão (Exibido quando a viatura NÃO for compartilhada) */}
          {!usoCompartilhado && (
            <div className="bg-slate-950/70 p-5 rounded-2xl border border-slate-800/80 space-y-4 animate-fadeIn">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-800/80 text-xs font-bold text-white uppercase tracking-wider">
                <UserCheck className="w-4 h-4 text-emerald-400" />
                <span>Bloco 3: Vínculo do Motorista Padrão</span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 uppercase mb-1">
                  Selecione o Condutor Responsável Padrão
                </label>
                <select
                  value={motoristaId}
                  onChange={e => setMotoristaId(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white focus:outline-none focus:border-brand-primary cursor-pointer"
                >
                  <option value="">Selecione um condutor responsável...</option>
                  {motoristas.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.nome} — CNH Categoria {m.cnh_categoria} (CPF: {m.cpf})
                    </option>
                  ))}
                </select>
                <span className="text-[10px] text-slate-500 block mt-1">
                  Como a viatura não é de uso compartilhado, as rotas e telemetria serão atribuídas a este condutor responsável. Você também pode cadastrar novos condutores na aba &quot;Motoristas &amp; Utilizadores&quot;.
                </span>
              </div>
            </div>
          )}

          </div>

          {/* Rodapé Fixo com Botões de Ação */}
          <div className="flex items-center justify-end gap-3 p-4 sm:p-5 border-t border-slate-800 bg-slate-950/90 flex-shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={salvando}
              className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
            >
              Cancelar
            </button>

            <button
              type="submit"
              disabled={salvando}
              className="px-6 py-2.5 bg-brand-primary hover:bg-brand-primary-hover text-white text-xs font-bold rounded-xl shadow-lg shadow-brand-primary/25 transition-all flex items-center gap-2 active:scale-95 cursor-pointer"
            >
              {salvando ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>
                {salvando 
                  ? 'Gravando Informações...' 
                  : veiculoParaEditar 
                  ? 'Salvar Informações' 
                  : 'Gravar Cadastro Unificado'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
