// ============================================================================
// FROTAS 360 - INTERFACES TYPESCRIPT ESTRITAS PARA SCHEMA SUPABASE POSTGRESQL
// COM SUPORTE HIERÁRQUICO MULTI-PERFIL (PREFEITURAS / EMPRESAS / PARTICULAR)
// ============================================================================

export type StatusEntidade = 'ativo' | 'inativo' | 'suspenso';

export type TipoContaTenant = 'particular' | 'empresa' | 'governo';

export type StatusOperacionalVeiculo = 
  | 'em_transito' 
  | 'parado_ligado' 
  | 'desligado' 
  | 'disponivel'
  | 'em_manutencao' 
  | 'sem_comunicacao'
  | 'alerta_critico';

export const STATUS_ROTULOS = {
  em_transito: { nome: 'Em Trânsito', cor: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/20' },
  parado_ligado: { nome: 'Parado Ligado', cor: 'text-amber-400', bg: 'bg-amber-500/10', border: 'border-amber-500/20' },
  desligado: { nome: 'Desligado', cor: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/20' },
  disponivel: { nome: 'Disponível', cor: 'text-cyan-400', bg: 'bg-cyan-500/10', border: 'border-cyan-500/20' },
  alerta_critico: { nome: 'Alerta Crítico', cor: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/20' },
  sem_comunicacao: { nome: 'Sem Conexão / Armazenando Localmente', cor: 'text-amber-400', bg: 'bg-amber-500/15', border: 'border-amber-500/30' },
  em_manutencao: { nome: 'Em Manutenção', cor: 'text-purple-400', bg: 'bg-purple-500/10', border: 'border-purple-500/20' }
} as const;

export interface MetricasConsolidadasViagem {
  distanciaKm: number;
  tempoTransitoMin: number;
  tempoParadoMin: number;
  velocidadeMaximaKmH: number;
  velocidadeMediaKmH: number;
  consumoMedioKmL: number | null;
  litrosConsumidos?: number;
  custoTotalEstimado?: number;
  tempMotorMax: number | null;
  rpmMaximo: number | null;
  tensaoBateriaMin: number | null;
  alertaSuperaquecimento: boolean;
}

export type TipoFonteRastreamento = 'celular' | 'obd_bluetooth' | 'obd_4g' | 'obd2' | 'hibrido';

export type FonteDadoPosicao = 'celular' | 'obd_bluetooth' | 'obd_4g' | 'obd2' | 'simulacao';

export type QualidadeMedicaoOdometria = 'OBD2_4G_NATIVO' | 'OBD2_BLUETOOTH' | 'FUSAO_HIBRIDA' | 'GPS_PURO' | 'PADRAO_GPS';

export type ProtocoloRastreador = 
  | 'gt06' 
  | 'h02' 
  | 'teltonika' 
  | 'queclink' 
  | 'suntech'
  | 'pwa_gps';

export type SeveridadeAlerta = 
  | 'baixa' 
  | 'media' 
  | 'alta' 
  | 'critica';

export type TipoAlerta = 
  | 'excesso_velocidade' 
  | 'superaquecimento_motor' 
  | 'bateria_baixa' 
  | 'ignicao_indevida' 
  | 'desconexao_rastreador' 
  | 'violacao_cerca' 
  | 'dtc_ecu_critico';

export type ModuloChave = 
  | 'painel_cco'
  | 'veiculos'
  | 'secretarias'
  | 'motoristas'
  | 'usuarios'
  | 'tenants'
  | 'dispositivos'
  | 'rotas'
  | 'alertas'
  | 'parametrizacao'
  | 'rbac'
  // Compatibilidade legada com chaves antigas
  | 'dashboard_cco'
  | 'gestao_veiculos'
  | 'dispositivos_obd2'
  | 'historico_rotas'
  | 'central_alertas'
  | 'parametrizacao_visual'
  | 'matriz_rbac';

export type AcaoPermissao = 'pode_ver' | 'pode_criar' | 'pode_editar' | 'pode_excluir';

// 1. Tabela: tenants
export interface Tenant {
  id: number | string;
  nome: string;
  razao_social?: string;
  nome_fantasia?: string;
  cnpj: string;
  cnpj_cpf?: string;
  email_contato?: string;
  telefone?: string;
  plano?: string;
  slug: string;
  tipo_conta: TipoContaTenant; // 'particular' | 'empresa' | 'governo'
  limite_veiculos?: number;
  tempo_min_parada_min?: number;
  raio_parada_metros?: number;
  velocidade_parado_kmh?: number;
  status: StatusEntidade;
  logo_url?: string;
  criado_em: string;
  atualizado_em?: string;
}

// 2. Tabela Nova: unidades_departamentos (Secretarias / Departamentos / Filiais)
export interface UnidadeDepartamento {
  id: number | string;
  tenant_id: number | string;
  nome: string;
  sigla: string;
  responsavel_nome: string;
  telefone: string;
  criado_em: string;
}

// 3. Tabela: usuarios
export interface Usuario {
  id: number | string;
  tenant_id: number | string;
  perfil_id?: number | string;
  departamento_id?: number | string | null; // null = acesso global; preenchido = restrito ao departamento
  nome: string;
  email: string;
  cargo?: string;
  telefone?: string;
  status?: StatusEntidade;
  ativo?: number | boolean;
  is_superadmin?: number | boolean;
  perfil?: string;
  nome_perfil?: string;
  secretaria_nome?: string;
  razao_social?: string;
  nome_fantasia?: string;
  tipo_conta?: TipoContaTenant;
  senha?: string;
  senha_hash?: string;
  ultimo_login?: string | null;
  criado_em: string;
}

// 4. Tabela: motoristas
export interface Motorista {
  id: number | string;
  tenant_id: number | string;
  departamento_id?: number | string | null;
  nome: string;
  nome_completo?: string; // Aliás / espelho de nome
  cpf: string;
  cnh?: string; // Aliás de cnh_numero
  cnh_numero: string;
  cnh_categoria: string;
  cnh_validade: string;
  rfid_tag: string;
  tag_rfid?: string; // Aliás de rfid_tag
  telefone: string;
  token_acesso?: string | null; // Token de autenticação rápida PWA sem atrito
  status: StatusEntidade;
  ativo?: number;
  foto_url?: string;
  criado_em: string;
  departamento?: UnidadeDepartamento;
  departamento_nome?: string;
  departamento_sigla?: string;
  secretaria_nome?: string;
}

// 5. Tabela: veiculos (com telemetria ECU em cache em tempo real e vínculos hierárquicos)
export interface Veiculo {
  id: number | string;
  tenant_id: number | string;
  dispositivo_id?: number | string | null;
  motorista_id?: number | string | null;
  motorista_padrao_id?: number | string | null; // Aliás / FK motorista padrão
  departamento_id?: number | string | null; // FK para unidades_departamentos
  numero_patrimonio?: string | null; // Tombamento público / Patrimônio
  patrimonio_numero?: string | null; // Aliás de numero_patrimonio
  placa: string;
  marca: string;
  modelo: string;
  ano: number;
  ano_fabricacao?: number; // Aliás de ano
  cor: string;
  chassi: string;
  renavam: string;
  tipo_combustivel: string;
  consumo_medio_kml?: number; // km/L padrão do veículo (ex: 12.0)
  consumo_medio_padrao?: number; // Aliás compatível para consumo_medio_kml
  preco_combustivel_atual?: number; // R$/L padrão do veículo (ex: 5.89)
  odometro_km: number;
  odometro_atual_km?: number; // Aliás odometro_km
  horimetro_horas: number;
  em_viagem?: boolean | null;
  status_operacional: StatusOperacionalVeiculo;
  status?: 'ativo' | 'inativo' | string;
  // Cache de telemetria volátil e ECU
  ultima_latitude: number;
  ultima_longitude: number;
  ultima_velocidade: number; // km/h
  ultimo_rumo: number; // 0 - 360 graus
  ultima_ignicao: boolean | number; // 1 ligada, 0 desligada
  ultima_temperatura_motor?: number; // °C
  ultimo_rpm?: number; // rotações por minuto
  ultima_tensao_bateria?: number; // Volts (ex: 12.6V, 24.2V)
  ultimo_nivel_combustivel?: number; // % (0 - 100)
  ultimo_consumo_kml?: number; // km/L
  ultimo_consumo_lh?: number; // L/h
  ultima_atualizacao: string;
  
  // Rastreamento Híbrido, Bluetooth & Telemetria Flexível
  fonte_dado?: FonteDadoPosicao; // 'celular' | 'obd_bluetooth' | 'obd2' | 'simulacao'
  tipo_fonte_rastreamento?: TipoFonteRastreamento; // 'celular' | 'obd_bluetooth' | 'obd2' | 'hibrido'
  modalidade_rastreamento?: TipoFonteRastreamento | string; // Aliás de tipo_fonte_rastreamento
  precisao_gps?: number; // Metros
  capturado_em?: string; // ISO 8601 original do sensor/GPS
  sincronizado_em?: string; // ISO 8601 da gravação no Supabase
  nome_bluetooth?: string | null; // Apelido ou nome Bluetooth do leitor ELM327 (ex: OBDII)
  bluetooth_nome_dispositivo?: string | null; // Aliás de nome_bluetooth
  obd_mac_bluetooth?: string | null; // Endereço MAC do adaptador OBD2 Bluetooth ELM327 (ex: 00:1D:A5:68:98:8B)
  bluetooth_mac_dispositivo?: string | null; // Aliás compatível com coluna dedicada no Supabase
  uso_compartilhado?: boolean | number; // 1 = compartilhado entre servidores / condutores, 0 = exclusivo
  viatura_compartilhada?: boolean | number; // Aliás de uso_compartilhado
  motorista_ativo_id?: string | number | null; // ID do condutor em turno
  motorista_ativo_nome?: string | null; // Nome do condutor em turno
  device_uuid_ativo?: string | null; // UUID do smartphone ativo no turno
  turno_iniciado_em?: string | null; // Data/hora do início da condução
  velocidade_minima_rastreio?: number; // km/h mínima para registrar pontos no histórico (ex: 1.5 a pé, 4.0 veículo)
  velocidade_minima_corte?: number; // Aliás de velocidade_minima_rastreio
  foto_url?: string; // DataURL WebP ou URL da foto da viatura
  
  // Relações resolvidas em tempo de execução
  motorista?: Motorista;
  dispositivo?: DispositivoRastreador;
  departamento?: UnidadeDepartamento;
}

// 6. Tabela: dispositivos_rastreador
export interface DispositivoRastreador {
  id: number | string;
  tenant_id: number | string;
  veiculo_id?: number | string | null;
  tipo_fonte?: TipoFonteRastreamento; // 'celular' | 'obd_bluetooth' | 'obd2' | 'hibrido'
  device_uuid?: string; // Identificador único do aparelho celular (PWA)
  nome_bluetooth?: string; // Nome Bluetooth do leitor ELM327
  identificador_hardware?: string | null; // IMEI (4G) ou endereço MAC Bluetooth (ELM327)
  mac_bluetooth?: string | null; // Endereço MAC normalizado do adaptador OBD2 Bluetooth
  imei: string;
  modelo_hardware?: string; // Ex: Teltonika FMB920, Suntech ST310U, Coban TK303G, PWA Mobile GPS, ELM327 Bluetooth
  numero_chip_sim: string;
  operadora: string;
  protocolo: ProtocoloRastreador;
  porta_servidor: number;
  status_conexao: 'online' | 'offline' | 'em_espera';
  ultima_comunicacao: string;
  veiculo_placa?: string;
  veiculo_modelo?: string;
}

// 7. Tabela: historico_posicoes
export interface HistoricoPosicao {
  id: number | string;
  tenant_id?: number | string;
  veiculo_id: number | string;
  dispositivo_id: number | string;
  motorista_id?: number | string | null;
  sessao_id?: string | number | null;
  latitude: number;
  longitude: number;
  velocidade: number;
  rumo: number;
  ignicao: boolean | number;
  temperatura_motor?: number;
  rpm?: number;
  tensao_bateria?: number;
  odometro: number;
  odometro_km?: number;
  distancia_percorrida_m?: number;
  fonte_dado?: FonteDadoPosicao;
  precisao_gps?: number;
  capturado_em?: string;
  sincronizado_em?: string;
  dados_extras_json?: {
    dtc_codes?: string[];
    combustivel_nivel_percent?: number;
    pressao_oleo_bar?: number;
    posicao_acelerador_percent?: number;
    temperatura_ar_admissao?: number;
    pressao_coletor_kpa?: number;
    carga_motor_percent?: number;
    motorista_id?: number | string | null;
    motorista_nome?: string | null;
    device_uuid?: string;
    fonte_dado?: FonteDadoPosicao;
    [key: string]: any;
  } | string;
  data_hora: string;
  data_hora_gps?: string;
  data_hora_servidor?: string;
}

// 7.1 Fila de Posições Offline (IndexedDB / LocalStorage)
export interface PontoOfflineFila {
  id: string;
  veiculo_id: number | string;
  tenant_id?: number | string;
  motorista_id?: number | string | null;
  motorista_nome?: string | null;
  sessao_id?: string | number | null;
  device_uuid?: string;
  latitude: number;
  longitude: number;
  velocidade: number;
  rumo?: number;
  precisao?: number;
  precisao_gps?: number;
  distancia_percorrida_m?: number;
  ignicao?: boolean | number;
  temperatura_motor?: number;
  rpm?: number;
  tensao_bateria?: number;
  nivel_combustivel?: number;
  odometro_km?: number;
  maf_gs?: number;
  consumo_lh?: number;
  km_l?: number;
  capturado_em: string;
  sincronizado_em?: string;
  fonte_dado: 'celular' | 'obd_bluetooth' | 'obd2';
  sync_status?: 'pendente' | 'sincronizado' | 'erro';
  tentativas?: number;
}

// 7.2 Tabela: sessoes_viatura (Sessões ativas iniciadas via QR Code no PWA)
export interface SessaoViatura {
  id: string | number;
  tenant_id: string | number;
  veiculo_id: string | number;
  motorista_id: string | number;
  iniciado_em: string;
  encerrado_em?: string | null;
  finalizado_em?: string | null;
  status: 'ativo' | 'finalizado' | 'encerrado';
  device_uuid?: string | null;
  origem_rastreamento?: string;
  origem_nome?: string;
  origem_lat?: number;
  origem_lng?: number;
  destino_nome?: string;
  destino_lat?: number;
  destino_lng?: number;
  km_inicial?: number;
  hodometro_inicial?: number;
  km_final?: number;
  hodometro_final?: number;
  distancia_km?: number;
  distancia_total_km?: number;
  distancia_gps_m?: number;
  distancia_obd_m?: number;
  distancia_final_m?: number;
  qualidade_medicao?: QualidadeMedicaoOdometria | string;
  duracao_minutos?: number;
  consumo_medio_kml?: number;
  velocidade_maxima?: number;
  tempo_parado_minutos?: number;
  paradas_json?: string | null;
  temp_motor_max?: number | null;
  alerta_superaquecimento?: number | null;
  rpm_maximo?: number | null;
  tensao_bateria_min?: number | null;
  trajeto_polilinha?: string | null;
  expurgo_status?: 'pendente' | 'consolidado' | 'expurgado' | string | null;
  expurgado_em?: string | null;
  criado_em?: string;
  motoristas?: {
    nome?: string | null;
    cpf?: string | null;
    foto_url?: string | null;
    telefone?: string | null;
  } | null;
  motorista_nome?: string | null;
}

// 7.3 Relatório consolidado de sessão (sessoes_viatura + veiculos + motoristas + departamentos + tenants)
export interface RelatorioSessao extends SessaoViatura {
  motorista_nome?: string | null;
  motorista_cpf?: string | null;
  motorista_cnh?: string | null;
  motorista_foto_url?: string | null;
  motorista_departamento_nome?: string | null;
  veiculo_placa?: string | null;
  veiculo_marca?: string | null;
  veiculo_modelo?: string | null;
  veiculo_ano?: number | null;
  veiculo_chassi?: string | null;
  veiculo_foto_url?: string | null;
  veiculo_fonte?: string | null;
  veiculo_departamento_nome?: string | null;
  tenant_nome?: string | null;
  tenant_logo_url?: string | null;
}

// 8. Tabela: eventos_alertas
export interface EventoAlerta {
  id: number | string;
  tenant_id: number | string;
  veiculo_id: number | string;
  tipo_alerta: TipoAlerta;
  severidade: SeveridadeAlerta;
  titulo: string;
  descricao: string;
  valor_registrado: string;
  valor_limite: string;
  latitude: number;
  longitude: number;
  reconhecido: boolean | number;
  reconhecido_por?: string | null;
  data_reconhecimento?: string | null;
  data_hora: string;
  
  // Relacionamento preenchido para UI
  veiculo_placa?: string;
  veiculo_modelo?: string;
  numero_patrimonio?: string;
  departamento_sigla?: string;
}

// 9. Tabela: parametrizacao_sistema (White-Label)
export interface ParametrizacaoSistema {
  id: number | string;
  tenant_id: number | string;
  nome_sistema: string;
  logo_url: string;
  favicon_url: string;
  cor_primaria?: string;
  cor_secundaria?: string;
  cor_destaque: string;
  modo_padrao_tema: 'dark' | 'light' | 'system';
  tempo_alerta_parada_minutos?: number;
  modo_operacao_corridas?: 'manual' | 'automatico' | 'hibrido';
  tempo_tolerancia_desligado_minutos?: number;
  modo_encerramento_viagem?: 'MODO_A_PARADAS' | 'MODO_B_IMEDIATO';
  modo_operacao?: 'modo_a' | 'modo_b' | string;
  tolerancia_parada_minutos?: number;
  tolerancia_veiculo_parado_minutos?: number;
  gatilho_disparo?: string;
  preco_combustivel?: number;
  tolerancia_motor_desligado_minutos?: number;
  modo_silencioso_ativo?: boolean;
  atualizado_em: string;
}

// 10. Tabela: perfis_acesso
export interface PerfilAcesso {
  id: number | string;
  tenant_id: number | string;
  nome_perfil: string;
  descricao: string;
  is_superadmin: boolean | number;
  ativo: boolean | number;
  criado_em: string;
  permissoes?: PerfilPermissaoModulo[];
}

// 11. Tabela: perfil_permissoes_modulos (Matriz RBAC)
export interface PerfilPermissaoModulo {
  id?: number | string;
  tenant_id?: number | string;
  perfil_id: number | string;
  modulo_chave: ModuloChave;
  modulo_nome: string;
  pode_ver: boolean | number;
  pode_criar: boolean | number;
  pode_editar: boolean | number;
  pode_excluir: boolean | number;
  atualizado_em?: string;
}

// Metadados dos Módulos para o Grid RBAC
export interface ModuloDefinicao {
  chave: ModuloChave;
  nome: string;
  descricao: string;
  icone: string;
  isSuperAdminOnly?: boolean;
}

export const MODULOS_SISTEMA: ModuloDefinicao[] = [
  {
    chave: 'painel_cco',
    nome: 'Painel CCO & Mapa em Tempo Real',
    descricao: 'Monitoramento no mapa, modo telão e telemetria volátil',
    icone: 'Activity'
  },
  {
    chave: 'veiculos',
    nome: 'Gestão de Viaturas & Patrimônio',
    descricao: 'Cadastro de veículos, tombamento patrimonial e vínculos',
    icone: 'Truck'
  },
  {
    chave: 'secretarias',
    nome: 'Secretarias Municipais & Órgãos',
    descricao: 'Estrutura administrativa, órgãos alocados e secretários',
    icone: 'Landmark'
  },
  {
    chave: 'motoristas',
    nome: 'Condutores & Motoristas de Frota',
    descricao: 'Cadastro de motoristas de campo, CNH, CPF e tags RFID',
    icone: 'UserCheck'
  },
  {
    chave: 'usuarios',
    nome: 'Usuários do Sistema & Acessos Operacionais',
    descricao: 'Operadores de despacho, fiscais, e-mails de login e perfis RBAC',
    icone: 'Users'
  },
  {
    chave: 'tenants',
    nome: 'Gestão de Tenants & Clientes SaaS',
    descricao: 'Criação e edição de prefeituras, empresas privadas e limites de frota',
    icone: 'Building2',
    isSuperAdminOnly: true
  },
  {
    chave: 'dispositivos',
    nome: 'Rastreadores OBD2 4G / Bluetooth',
    descricao: 'Gestão de hardwares 4G, protocolos de fábrica e operadoras',
    icone: 'Cpu'
  },
  {
    chave: 'rotas',
    nome: 'Histórico de Trajetos & Telemetria',
    descricao: 'Linha do tempo de trajetos, diagnósticos ECU e DTCs',
    icone: 'History'
  },
  {
    chave: 'alertas',
    nome: 'Central de Alertas Críticos',
    descricao: 'Ocorrências operacionais, avisos sonoros e reconhecimento',
    icone: 'AlertTriangle'
  },
  {
    chave: 'parametrizacao',
    nome: 'Parametrização Visual White-Label',
    descricao: 'Personalização White-Label, logotipo, favicon e temas',
    icone: 'Palette'
  },
  {
    chave: 'rbac',
    nome: 'Matriz RBAC & Perfis de Acesso',
    descricao: 'Controle de privilégios de acesso e matriz granular por perfil',
    icone: 'ShieldCheck'
  }
];

// Respostas da API Cloudflare D1
export interface D1QueryResult<T = any> {
  results: T[];
  success: boolean;
  meta: {
    duration?: number;
    rows_read?: number;
    rows_written?: number;
    changes?: number;
    last_row_id?: number;
  };
}

export interface D1ApiResponse<T = any> {
  result: D1QueryResult<T>[];
  success: boolean;
  errors: Array<{ code: number; message: string }>;
  messages: string[];
}
