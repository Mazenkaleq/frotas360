import { 
  Tenant, 
  UnidadeDepartamento,
  Usuario, 
  Motorista, 
  Veiculo, 
  DispositivoRastreador, 
  HistoricoPosicao, 
  EventoAlerta, 
  ParametrizacaoSistema, 
  PerfilAcesso, 
  PerfilPermissaoModulo,
  MODULOS_SISTEMA 
} from '../types';

// Tenant Oficial Padrão (Prefeitura de Campo Verde - Real Cloudflare D1)
export const SEED_TENANT: Tenant = {
  id: 'tenant-pmcv',
  nome: 'Prefeitura de Campo Verde',
  razao_social: 'Prefeitura Municipal de Campo Verde MT',
  nome_fantasia: 'Prefeitura de Campo Verde',
  cnpj: '24.950.495/0001-88',
  cnpj_cpf: '24.950.495/0001-88',
  email_contato: 'frotas@campoverde.mt.gov.br',
  telefone: '(66) 3419-1200',
  plano: 'enterprise',
  slug: 'prefeitura-de-campo-verde',
  tipo_conta: 'governo',
  limite_veiculos: 350,
  status: 'ativo',
  criado_em: '2026-10-19 17:37:47'
};

// Tenants reais sincronizados com o Cloudflare D1
export const SEED_TENANTS_LIST: Tenant[] = [
  {
    id: 'tenant-pmcv',
    nome: 'Prefeitura de Campo Verde',
    razao_social: 'Prefeitura Municipal de Campo Verde MT',
    nome_fantasia: 'Prefeitura de Campo Verde',
    cnpj: '24.950.495/0001-88',
    cnpj_cpf: '24.950.495/0001-88',
    email_contato: 'frotas@campoverde.mt.gov.br',
    telefone: '(66) 3419-1200',
    plano: 'enterprise',
    slug: 'prefeitura-de-campo-verde',
    tipo_conta: 'governo',
    limite_veiculos: 350,
    status: 'ativo',
    criado_em: '2026-10-19 17:37:47'
  },
  {
    id: 'tenant-matriz-global',
    nome: 'Frotas 360 SaaS',
    razao_social: 'Frotas 360 Matriz Corporativa',
    nome_fantasia: 'Frotas 360 SaaS',
    cnpj: '00.000.000/0001-00',
    cnpj_cpf: '00.000.000/0001-00',
    email_contato: 'mazenkaleq@gmail.com',
    telefone: '(66) 99999-9999',
    plano: 'enterprise',
    slug: 'frotas-360-saas',
    tipo_conta: 'governo',
    limite_veiculos: 9999,
    status: 'ativo',
    criado_em: '2026-10-19 18:35:59'
  },
  {
    id: '14329d27-48ed-4286-bc03-19ec72c316f5',
    nome: 'Prefeitura de Primavera do Leste',
    razao_social: 'Prefeitura Municipal de Primavera do Leste',
    nome_fantasia: 'Prefeitura de Primavera do Leste',
    cnpj: '03234567000189',
    cnpj_cpf: '03234567000189',
    email_contato: 'frotas@primaveradoleste.mt.gov.br',
    telefone: '(66) 3498-1234',
    plano: 'Governo CCO',
    slug: 'prefeitura-de-primavera-do-leste',
    tipo_conta: 'governo',
    limite_veiculos: 45,
    status: 'ativo',
    criado_em: '2026-10-20 11:17:20'
  }
];

// Unidades e Departamentos / Secretarias Municipais
export const SEED_DEPARTAMENTOS: UnidadeDepartamento[] = [
  {
    id: 'dep-01',
    tenant_id: 'tenant-pmcv',
    nome: 'Secretaria Municipal de Saúde (SAMU / Resgate)',
    sigla: 'SMS',
    responsavel_nome: 'Dra. Helena Barreto',
    telefone: '(11) 3244-1000',
    criado_em: '2026-01-10 08:00:00'
  },
  {
    id: 'dep-02',
    tenant_id: 'tenant-pmcv',
    nome: 'Guarda Civil Municipal / Segurança Urbana',
    sigla: 'GCM',
    responsavel_nome: 'Inspetor Carlos Santana',
    telefone: '(11) 3244-1530',
    criado_em: '2026-01-10 08:00:00'
  },
  {
    id: 'dep-03',
    tenant_id: 'tenant-pmcv',
    nome: 'Secretaria de Obras, Infraestrutura & Vias Públicas',
    sigla: 'SMOSP',
    responsavel_nome: 'Eng. Marcelo Ribeiro',
    telefone: '(11) 3244-2000',
    criado_em: '2026-01-10 08:00:00'
  },
  {
    id: 'dep-04',
    tenant_id: 'tenant-pmcv',
    nome: 'Serviço Municipal de Limpeza Urbana & Coleta',
    sigla: 'COMLURB',
    responsavel_nome: 'Beatriz Vasconcelos',
    telefone: '(11) 3244-3000',
    criado_em: '2026-01-10 08:00:00'
  }
];

export const SEED_PERFIS: PerfilAcesso[] = [
  {
    id: 'perfil-master-01',
    tenant_id: 'tenant-pmcv',
    nome_perfil: 'Super Administrador CCO',
    descricao: 'Acesso irrestrito a todas as secretarias municipais, parametrização e gestão RBAC.',
    is_superadmin: 1,
    ativo: 1,
    criado_em: '2026-01-10 08:30:00'
  },
  {
    id: 'perfil-gestor-secretaria-02',
    tenant_id: 'tenant-pmcv',
    nome_perfil: 'Gestor Setorial de Secretaria',
    descricao: 'Monitoramento exclusivo das viaturas e operadores vinculados ao seu departamento.',
    is_superadmin: 0,
    ativo: 1,
    criado_em: '2026-01-11 09:15:00'
  },
  {
    id: 'perfil-operador-frota-03',
    tenant_id: 'tenant-pmcv',
    nome_perfil: 'Operador de Despacho & Rastreamento',
    descricao: 'Acompanhamento de rotas e atendimento a chamados operacionais.',
    is_superadmin: 0,
    ativo: 1,
    criado_em: '2026-01-15 14:00:00'
  },
  {
    id: 'perfil-operador-mapa-04',
    tenant_id: 'tenant-pmcv',
    nome_perfil: 'Operador CCO - Apenas Mapa',
    descricao: 'Acesso estritamente visual ao mapa e viaturas em tempo real, sem acesso a módulos administrativos.',
    is_superadmin: 0,
    ativo: 1,
    criado_em: '2026-01-16 10:00:00'
  },
  {
    id: 'perfil-fiscal-05',
    tenant_id: 'tenant-pmcv',
    nome_perfil: 'Fiscal Municipal',
    descricao: 'Fiscalização de rotas, alertas e uso da frota pública.',
    is_superadmin: 0,
    ativo: 1,
    criado_em: '2026-01-16 11:00:00'
  }
];

export const SEED_PERMISSOES: PerfilPermissaoModulo[] = [
  // Superadmin tem tudo liberado (tanto perfil-master-01 quanto perfil-super-admin)
  ...MODULOS_SISTEMA.map((mod, idx) => ({
    id: `perm-master-${idx + 1}`,
    tenant_id: 'tenant-matriz-global',
    perfil_id: 'perfil-master-01',
    modulo_chave: mod.chave,
    modulo_nome: mod.nome,
    pode_ver: 1,
    pode_criar: 1,
    pode_editar: 1,
    pode_excluir: 1
  })),
  ...MODULOS_SISTEMA.map((mod, idx) => ({
    id: `perm-super-${idx + 1}`,
    tenant_id: 'tenant-matriz-global',
    perfil_id: 'perfil-super-admin',
    modulo_chave: mod.chave,
    modulo_nome: mod.nome,
    pode_ver: 1,
    pode_criar: 1,
    pode_editar: 1,
    pode_excluir: 1
  })),

  // Gestor Setorial
  { id: 'perm-gestor-1', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'painel_cco', modulo_nome: 'Painel CCO & Mapa em Tempo Real', pode_ver: 1, pode_criar: 0, pode_editar: 1, pode_excluir: 0 },
  { id: 'perm-gestor-2', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'veiculos', modulo_nome: 'Gestão de Viaturas & Patrimônio', pode_ver: 1, pode_criar: 1, pode_editar: 1, pode_excluir: 0 },
  { id: 'perm-gestor-3', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'secretarias', modulo_nome: 'Secretarias Municipais & Órgãos', pode_ver: 1, pode_criar: 1, pode_editar: 1, pode_excluir: 0 },
  { id: 'perm-gestor-4', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'motoristas', modulo_nome: 'Condutores & Motoristas de Frota', pode_ver: 1, pode_criar: 1, pode_editar: 1, pode_excluir: 0 },
  { id: 'perm-gestor-5', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'usuarios', modulo_nome: 'Usuários do Sistema & Acessos Operacionais', pode_ver: 1, pode_criar: 1, pode_editar: 1, pode_excluir: 0 },
  { id: 'perm-gestor-6', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'tenants', modulo_nome: 'Gestão de Tenants & Clientes SaaS', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-gestor-7', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'dispositivos', modulo_nome: 'Rastreadores OBD2 4G / Bluetooth', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-gestor-8', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'rotas', modulo_nome: 'Histórico de Trajetos & Telemetria', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-gestor-9', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'alertas', modulo_nome: 'Central de Alertas Críticos', pode_ver: 1, pode_criar: 0, pode_editar: 1, pode_excluir: 0 },
  { id: 'perm-gestor-10', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'parametrizacao', modulo_nome: 'Parametrização Visual White-Label', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-gestor-11', perfil_id: 'perfil-gestor-secretaria-02', modulo_chave: 'rbac', modulo_nome: 'Matriz RBAC & Perfis de Acesso', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },

  // Operador de Despacho & Rastreamento
  { id: 'perm-operador-1', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'painel_cco', modulo_nome: 'Painel CCO & Mapa em Tempo Real', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-2', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'veiculos', modulo_nome: 'Gestão de Viaturas & Patrimônio', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-3', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'secretarias', modulo_nome: 'Secretarias Municipais & Órgãos', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-4', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'motoristas', modulo_nome: 'Condutores & Motoristas de Frota', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-5', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'usuarios', modulo_nome: 'Usuários do Sistema & Acessos Operacionais', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-6', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'tenants', modulo_nome: 'Gestão de Tenants & Clientes SaaS', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-7', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'dispositivos', modulo_nome: 'Rastreadores OBD2 4G / Bluetooth', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-8', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'rotas', modulo_nome: 'Histórico de Trajetos & Telemetria', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-9', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'alertas', modulo_nome: 'Central de Alertas Críticos', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-10', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'parametrizacao', modulo_nome: 'Parametrização Visual White-Label', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-operador-11', perfil_id: 'perfil-operador-frota-03', modulo_chave: 'rbac', modulo_nome: 'Matriz RBAC & Perfis de Acesso', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },

  // Operador CCO - Apenas Mapa
  { id: 'perm-mapa-1', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'painel_cco', modulo_nome: 'Painel CCO & Mapa em Tempo Real', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-2', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'veiculos', modulo_nome: 'Gestão de Viaturas & Patrimônio', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-3', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'secretarias', modulo_nome: 'Secretarias Municipais & Órgãos', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-4', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'motoristas', modulo_nome: 'Condutores & Motoristas de Frota', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-5', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'usuarios', modulo_nome: 'Usuários do Sistema & Acessos Operacionais', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-6', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'tenants', modulo_nome: 'Gestão de Tenants & Clientes SaaS', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-7', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'dispositivos', modulo_nome: 'Rastreadores OBD2 4G / Bluetooth', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-8', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'rotas', modulo_nome: 'Histórico de Trajetos & Telemetria', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-9', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'alertas', modulo_nome: 'Central de Alertas Críticos', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-10', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'parametrizacao', modulo_nome: 'Parametrização Visual White-Label', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-mapa-11', perfil_id: 'perfil-operador-mapa-04', modulo_chave: 'rbac', modulo_nome: 'Matriz RBAC & Perfis de Acesso', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },

  // Fiscal Municipal
  { id: 'perm-fiscal-1', perfil_id: 'perfil-fiscal-05', modulo_chave: 'painel_cco', modulo_nome: 'Painel CCO & Mapa em Tempo Real', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-2', perfil_id: 'perfil-fiscal-05', modulo_chave: 'veiculos', modulo_nome: 'Gestão de Viaturas & Patrimônio', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-3', perfil_id: 'perfil-fiscal-05', modulo_chave: 'secretarias', modulo_nome: 'Secretarias Municipais & Órgãos', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-4', perfil_id: 'perfil-fiscal-05', modulo_chave: 'motoristas', modulo_nome: 'Condutores & Motoristas de Frota', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-5', perfil_id: 'perfil-fiscal-05', modulo_chave: 'usuarios', modulo_nome: 'Usuários do Sistema & Acessos Operacionais', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-6', perfil_id: 'perfil-fiscal-05', modulo_chave: 'tenants', modulo_nome: 'Gestão de Tenants & Clientes SaaS', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-7', perfil_id: 'perfil-fiscal-05', modulo_chave: 'dispositivos', modulo_nome: 'Rastreadores OBD2 4G / Bluetooth', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-8', perfil_id: 'perfil-fiscal-05', modulo_chave: 'rotas', modulo_nome: 'Histórico de Trajetos & Telemetria', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-9', perfil_id: 'perfil-fiscal-05', modulo_chave: 'alertas', modulo_nome: 'Central de Alertas Críticos', pode_ver: 1, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-10', perfil_id: 'perfil-fiscal-05', modulo_chave: 'parametrizacao', modulo_nome: 'Parametrização Visual White-Label', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 },
  { id: 'perm-fiscal-11', perfil_id: 'perfil-fiscal-05', modulo_chave: 'rbac', modulo_nome: 'Matriz RBAC & Perfis de Acesso', pode_ver: 0, pode_criar: 0, pode_editar: 0, pode_excluir: 0 }
];

export const SEED_USUARIOS: Usuario[] = [
  {
    id: 'usr-super-01',
    tenant_id: 'tenant-pmcv',
    perfil_id: 'perfil-master-01',
    departamento_id: null, // Acesso global irrestrito a todos os tenants e secretarias
    nome: 'Mazen Nafi (Superadmin Global)',
    email: 'mazenkaleq@gmail.com',
    cargo: 'Super Administrador Master Global',
    telefone: '(11) 98765-4321',
    status: 'ativo',
    ativo: 1,
    is_superadmin: 1,
    perfil: 'superadmin',
    ultimo_login: '2026-10-19 12:00:00',
    criado_em: '2026-01-01 00:00:00'
  },
  {
    id: 'usr-001',
    tenant_id: 'tenant-pmcv',
    perfil_id: 'perfil-master-01',
    departamento_id: null, // Acesso global a todos os departamentos
    nome: 'Mazen Adib Nafi',
    email: 'mazen.nafi@translog.com.br',
    cargo: 'Super Administrador CCO',
    telefone: '(11) 98765-4321',
    status: 'ativo',
    ativo: 1,
    is_superadmin: 1,
    perfil: 'superadmin',
    ultimo_login: '2026-10-19 10:15:00',
    criado_em: '2026-01-10 09:00:00'
  },
  {
    id: 'usr-002',
    tenant_id: 'tenant-pmcv',
    perfil_id: 'perfil-gestor-secretaria-02',
    departamento_id: 'dep-01', // Restrito à Saúde / SAMU
    nome: 'Dra. Helena Barreto',
    email: 'helena.barreto@prefeitura.gov.br',
    cargo: 'Coordenadora Médica do SAMU',
    telefone: '(11) 99123-4567',
    status: 'ativo',
    ativo: 1,
    is_superadmin: 0,
    perfil: 'gestor',
    ultimo_login: '2026-10-19 09:30:00',
    criado_em: '2026-01-11 10:00:00'
  }
];

export const SEED_MOTORISTAS: Motorista[] = [
  {
    id: 'mot-001',
    tenant_id: 'tenant-pmcv',
    nome: 'Sgt. Marcos Vinícius Paiva',
    cpf: '234.567.890-12',
    cnh_numero: '04987654321',
    cnh_categoria: 'D',
    cnh_validade: '2028-11-20',
    rfid_tag: 'RFID-GCM-0091',
    telefone: '(11) 97123-4567',
    token_acesso: 'tok-mot-001-gcm',
    status: 'ativo',
    criado_em: '2026-01-12 08:00:00'
  },
  {
    id: 'mot-002',
    tenant_id: 'tenant-pmcv',
    nome: 'Dr. Leonardo Castilho (Socorrista)',
    cpf: '345.678.901-23',
    cnh_numero: '05876543210',
    cnh_categoria: 'D',
    cnh_validade: '2027-06-15',
    rfid_tag: 'RFID-SAMU-022',
    telefone: '(11) 97234-5678',
    token_acesso: 'tok-mot-002-samu',
    status: 'ativo',
    criado_em: '2026-01-12 08:30:00'
  },
  {
    id: 'mot-003',
    tenant_id: 'tenant-pmcv',
    nome: 'Valdomiro Silveira Neto',
    cpf: '456.789.012-34',
    cnh_numero: '06765432109',
    cnh_categoria: 'E',
    cnh_validade: '2029-02-10',
    rfid_tag: 'RFID-OBR-881',
    telefone: '(11) 97345-6789',
    token_acesso: 'tok-mot-003-obr',
    status: 'ativo',
    criado_em: '2026-01-14 09:00:00'
  },
  {
    id: 'mot-004',
    tenant_id: 'tenant-pmcv',
    nome: 'Antônio Carlos Moreira',
    cpf: '567.890.123-45',
    cnh_numero: '07654321098',
    cnh_categoria: 'D',
    cnh_validade: '2028-09-05',
    rfid_tag: 'RFID-URB-310',
    telefone: '(11) 97456-7890',
    token_acesso: 'tok-mot-004-urb',
    status: 'ativo',
    criado_em: '2026-01-15 10:00:00'
  }
];

export const SEED_DISPOSITIVOS: DispositivoRastreador[] = [
  {
    id: 'disp-001',
    tenant_id: 'tenant-pmcv',
    veiculo_id: 'veic-01',
    imei: '864923058192001',
    numero_chip_sim: '+5511991001122',
    operadora: 'Vivo M2M 4G LTE Governamental',
    protocolo: 'teltonika',
    porta_servidor: 5027,
    status_conexao: 'online',
    ultima_comunicacao: '2026-10-19 10:14:32'
  },
  {
    id: 'disp-002',
    tenant_id: 'tenant-pmcv',
    veiculo_id: 'veic-02',
    imei: '864923058192002',
    numero_chip_sim: '+5511991002233',
    operadora: 'Claro IoT Multi-Carrier',
    protocolo: 'gt06',
    porta_servidor: 5023,
    status_conexao: 'online',
    ultima_comunicacao: '2026-10-19 10:14:10'
  },
  {
    id: 'disp-003',
    tenant_id: 'tenant-pmcv',
    veiculo_id: 'veic-03',
    imei: '864923058192003',
    numero_chip_sim: '+5511991003344',
    operadora: 'TIM Corporate IoT',
    protocolo: 'suntech',
    porta_servidor: 5011,
    status_conexao: 'online',
    ultima_comunicacao: '2026-10-19 10:13:55'
  },
  {
    id: 'disp-004',
    tenant_id: 'tenant-pmcv',
    veiculo_id: 'veic-04',
    imei: '864923058192004',
    numero_chip_sim: '+5511991004455',
    operadora: 'Vodafone Roaming M2M',
    protocolo: 'h02',
    porta_servidor: 5013,
    status_conexao: 'online',
    ultima_comunicacao: '2026-10-19 10:11:19'
  }
];

// 4 Veículos Oficiais (veic-01 a veic-04) do Cloudflare D1
export const SEED_VEICULOS: Veiculo[] = [
  {
    id: 'veic-01',
    tenant_id: 'tenant-pmcv',
    dispositivo_id: 'disp-001',
    motorista_id: 'mot-001',
    departamento_id: 'dep-02', // Guarda Civil Metropolitana
    numero_patrimonio: 'PAT-2024-GCM-041',
    placa: 'GCM-1901',
    marca: 'Toyota',
    modelo: 'Hilux 4x4 Viatura Tática Operacional',
    ano: 2024,
    cor: 'Azul Marinho Oficial',
    chassi: '9BR88192023TY99120',
    renavam: '01827364519',
    tipo_combustivel: 'Diesel S10',
    odometro_km: 34210.5,
    horimetro_horas: 1420.0,
    status_operacional: 'em_transito',
    // Região Central / Praça da Sé, SP
    ultima_latitude: -23.5489,
    ultima_longitude: -46.6388,
    ultima_velocidade: 58.0,
    ultimo_rumo: 140, // Sudeste
    ultima_ignicao: 1,
    ultima_temperatura_motor: 88.5,
    ultimo_rpm: 1850,
    ultima_tensao_bateria: 14.2, // 12V alternador ativo
    ultimo_nivel_combustivel: 74,
    ultimo_consumo_kml: 13.8,
    ultimo_consumo_lh: 4.2,
    ultima_atualizacao: '2026-10-19 10:15:32'
  },
  {
    id: 'veic-02',
    tenant_id: 'tenant-pmcv',
    dispositivo_id: 'disp-002',
    motorista_id: 'mot-002',
    departamento_id: 'dep-01', // Secretaria Municipal de Saúde (SAMU)
    numero_patrimonio: 'PAT-2023-SMS-019',
    placa: 'SAM-0192',
    marca: 'Mercedes-Benz',
    modelo: 'Sprinter 416 UTI Móvel SAMU',
    ano: 2023,
    cor: 'Branco / Vermelho Resgate',
    chassi: '9BM958045MB029811',
    renavam: '00987612345',
    tipo_combustivel: 'Diesel S10',
    odometro_km: 78420.0,
    horimetro_horas: 2810.4,
    status_operacional: 'em_transito',
    // Deslocamento rápido Av. Paulista sentido HC
    // Alerta Crítico: 104.5°C
    ultima_latitude: -23.5580,
    ultima_longitude: -46.6530,
    ultima_velocidade: 88.4,
    ultimo_rumo: 245, // Sudoeste
    ultima_ignicao: 1,
    ultima_temperatura_motor: 104.5, // Superaquecimento Crítico
    ultimo_rpm: 2750,
    ultima_tensao_bateria: 14.4,
    ultimo_nivel_combustivel: 62,
    ultimo_consumo_kml: 8.5,
    ultimo_consumo_lh: 10.4,
    ultima_atualizacao: '2026-10-19 10:15:10'
  },
  {
    id: 'veic-03',
    tenant_id: 'tenant-pmcv',
    dispositivo_id: 'disp-003',
    motorista_id: 'mot-003',
    departamento_id: 'dep-03', // Secretaria de Obras
    numero_patrimonio: 'PAT-2022-OBR-108',
    placa: 'OBR-4421',
    marca: 'Caterpillar',
    modelo: 'M315D2 Escavadeira Hidráulica',
    ano: 2022,
    cor: 'Amarelo Segurança',
    chassi: '9BSYS4X2003889101',
    renavam: '01827364501',
    tipo_combustivel: 'Diesel S10',
    odometro_km: 12450.0,
    horimetro_horas: 4850.0,
    status_operacional: 'parado_ligado', // Operando motor estacionário
    // Obra viária Marginal Tietê
    ultima_latitude: -23.5180,
    ultima_longitude: -46.6230,
    ultima_velocidade: 0.0,
    ultimo_rumo: 90,
    ultima_ignicao: 1,
    ultima_temperatura_motor: 84.0,
    ultimo_rpm: 1200,
    ultima_tensao_bateria: 27.2, // Equipamento pesado 24V
    ultimo_nivel_combustivel: 85,
    ultimo_consumo_kml: 0.0,
    ultimo_consumo_lh: 3.2,
    ultima_atualizacao: '2026-10-19 10:14:55'
  },
  {
    id: 'veic-04',
    tenant_id: 'tenant-pmcv',
    dispositivo_id: 'disp-004',
    motorista_id: 'mot-004',
    departamento_id: 'dep-04', // Limpeza Urbana
    numero_patrimonio: 'PAT-2024-URB-077',
    placa: 'LMP-8830',
    marca: 'Volkswagen',
    modelo: 'Constellation 17.260 Compactador',
    ano: 2024,
    cor: 'Laranja / Branco',
    chassi: '9BW958100VW992810',
    renavam: '01122334455',
    tipo_combustivel: 'Diesel S10',
    odometro_km: 41120.3,
    horimetro_horas: 1980.5,
    status_operacional: 'desligado', // Garagem Central
    ultima_latitude: -23.5350,
    ultima_longitude: -46.6610,
    ultima_velocidade: 0.0,
    ultimo_rumo: 0,
    ultima_ignicao: 0,
    ultima_temperatura_motor: 41.0,
    ultimo_rpm: 0,
    ultima_tensao_bateria: 24.8,
    ultimo_nivel_combustivel: 45,
    ultimo_consumo_kml: 0.0,
    ultimo_consumo_lh: 0.0,
    ultima_atualizacao: '2026-10-19 10:12:19'
  }
];

// Alertas pendentes oficiais vinculados aos veículos D1
export const SEED_ALERTAS: EventoAlerta[] = [
  {
    id: 'alt-001',
    tenant_id: 'tenant-pmcv',
    veiculo_id: 'veic-02',
    tipo_alerta: 'superaquecimento_motor',
    severidade: 'critica',
    titulo: 'Superaquecimento Crítico no Motor da Ambulância',
    descricao: 'Sensor de temperatura da ECU do SAMU registrou 104.5°C durante deslocamento prioritário. Risco de avaria no sistema de arrefecimento.',
    valor_registrado: '104.5 °C',
    valor_limite: '100.0 °C',
    latitude: -23.5580,
    longitude: -46.6530,
    reconhecido: 0,
    reconhecido_por: null,
    data_reconhecimento: null,
    data_hora: '2026-10-19 10:14:05',
    veiculo_placa: 'SAM-0192',
    veiculo_modelo: 'Sprinter 416 UTI Móvel',
    numero_patrimonio: 'PAT-2023-SMS-019',
    departamento_sigla: 'SMS'
  },
  {
    id: 'alt-002',
    tenant_id: 'tenant-pmcv',
    veiculo_id: 'veic-01',
    tipo_alerta: 'violacao_cerca',
    severidade: 'media',
    titulo: 'Viatura GCM Fora do Perímetro Setorial',
    descricao: 'Viatura ultrapassou o limite operacional do Centro Histórico sem despacho prévio de ocorrência.',
    valor_registrado: 'Setor 04 (Leste)',
    valor_limite: 'Setor 01 (Centro)',
    latitude: -23.5489,
    longitude: -46.6388,
    reconhecido: 0,
    reconhecido_por: null,
    data_reconhecimento: null,
    data_hora: '2026-10-19 10:13:30',
    veiculo_placa: 'GCM-1901',
    veiculo_modelo: 'Hilux 4x4 Tática',
    numero_patrimonio: 'PAT-2024-GCM-041',
    departamento_sigla: 'GCM'
  }
];

export const SEED_PARAMETRIZACAO: ParametrizacaoSistema = {
  id: 'param-001',
  tenant_id: 'tenant-pmcv',
  nome_sistema: 'Frotas 360 CCO Municipal',
  logo_url: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?w=160&auto=format&fit=crop&q=80',
  favicon_url: 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>🏛️</text></svg>',
  cor_primaria: '#0284c7',
  cor_secundaria: '#4f46e5',
  cor_destaque: '#10b981',
  modo_padrao_tema: 'dark',
  tempo_alerta_parada_minutos: 10,
  modo_operacao_corridas: 'hibrido',
  tempo_tolerancia_desligado_minutos: 10,
  modo_encerramento_viagem: 'MODO_B_IMEDIATO',
  tolerancia_motor_desligado_minutos: 10,
  modo_silencioso_ativo: false,
  atualizado_em: '2026-10-19 08:00:00'
};

export const SEED_HISTORICO_VEICULO_1: HistoricoPosicao[] = [
  {
    id: 'hp-001',
    veiculo_id: 'veic-01',
    dispositivo_id: 'disp-001',
    latitude: -23.5650,
    longitude: -46.6500,
    velocidade: 52.0,
    rumo: 135,
    ignicao: 1,
    temperatura_motor: 86.5,
    rpm: 1780,
    tensao_bateria: 14.1,
    odometro: 34190.0,
    dados_extras_json: { dtc_codes: [], combustivel_nivel_percent: 78, pressao_oleo_bar: 4.8 },
    data_hora: '2026-10-19 09:50:00'
  },
  {
    id: 'hp-002',
    veiculo_id: 'veic-01',
    dispositivo_id: 'disp-001',
    latitude: -23.5570,
    longitude: -46.6450,
    velocidade: 56.3,
    rumo: 138,
    ignicao: 1,
    temperatura_motor: 87.2,
    rpm: 1820,
    tensao_bateria: 14.2,
    odometro: 34200.5,
    dados_extras_json: { dtc_codes: [], combustivel_nivel_percent: 77, pressao_oleo_bar: 4.9 },
    data_hora: '2026-10-19 10:05:00'
  },
  {
    id: 'hp-003',
    veiculo_id: 'veic-01',
    dispositivo_id: 'disp-001',
    latitude: -23.5489,
    longitude: -46.6388,
    velocidade: 58.0,
    rumo: 140,
    ignicao: 1,
    temperatura_motor: 88.5,
    rpm: 1850,
    tensao_bateria: 14.2,
    odometro: 34210.5,
    dados_extras_json: { dtc_codes: [], combustivel_nivel_percent: 76, pressao_oleo_bar: 4.9 },
    data_hora: '2026-10-19 10:15:32'
  }
];
