import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

// Carrega variáveis do .env
const envText = fs.readFileSync('.env', 'utf8');
const env = {};
envText.split('\n').forEach(l => {
  const [k, ...v] = l.trim().split('=');
  if (k && !k.startsWith('#')) env[k] = v.join('=').trim();
});

const cfAccount = env.VITE_CF_ACCOUNT_ID;
const cfDb = env.VITE_CF_DATABASE_ID;
const cfToken = env.VITE_CF_API_TOKEN;
const sbUrl = env.VITE_SUPABASE_URL;
const sbKey = env.VITE_SUPABASE_ANON_KEY;

if (!cfAccount || !cfDb || !cfToken) {
  console.error('❌ Credenciais Cloudflare D1 incompletas no arquivo .env!');
  process.exit(1);
}

if (!sbUrl || !sbKey) {
  console.error('❌ Credenciais Supabase incompletas no arquivo .env!');
  process.exit(1);
}

const supabase = createClient(sbUrl, sbKey, {
  auth: { persistSession: false }
});

const D1_QUERY_URL = `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/d1/database/${cfDb}/query`;

async function executeD1Query(sql, params = []) {
  const res = await fetch(D1_QUERY_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${cfToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ sql, params })
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`D1 HTTP Error ${res.status}: ${txt}`);
  }

  const json = await res.json();
  if (!json.success) {
    throw new Error(`D1 Query Error: ${JSON.stringify(json.errors || json)}`);
  }

  return json.result?.[0]?.results || [];
}

function parseJsonSafe(val) {
  if (!val) return null;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return val;
  }
}

function toBooleanSafe(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1;
  if (typeof val === 'string') {
    const s = val.toLowerCase().trim();
    return s === '1' || s === 'true' || s === 't';
  }
  return Boolean(val);
}

// Filtra apenas as propriedades conhecidas e mapeadas para o schema do Supabase
function normalizarRegistro(tabela, row, contexto = {}) {
  const r = { ...row };

  switch (tabela) {
    case 'tenants':
      return {
        id: String(r.id),
        nome_oficial: r.razao_social || r.nome_fantasia || r.id,
        nome_fantasia: r.nome_fantasia || r.razao_social || r.id,
        cnpj_cpf: r.cnpj_cpf || null,
        email_contato: r.email_contato || null,
        limite_veiculos: Number(r.limite_veiculos || 50),
        tipo_conta: r.tipo_conta || 'governo',
        criado_em: r.criado_em || new Date().toISOString(),
        atualizado_em: r.atualizado_em || new Date().toISOString()
      };

    case 'perfis_acesso':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        nome_perfil: r.nome_perfil || r.nome || 'Perfil',
        descricao: r.descricao || null,
        criado_em: r.criado_em || new Date().toISOString()
      };

    case 'perfil_permissoes_modulos':
      return {
        id: String(r.id),
        perfil_id: String(r.perfil_id),
        modulo_chave: String(r.modulo_chave),
        pode_visualizar: toBooleanSafe(r.pode_visualizar ?? r.pode_ver),
        pode_editar: toBooleanSafe(r.pode_editar),
        pode_excluir: toBooleanSafe(r.pode_excluir)
      };

    case 'usuarios': {
      let resolvedPerfilId = r.perfil_id ? String(r.perfil_id) : null;
      if (!resolvedPerfilId && r.perfil) {
        const perfilStr = String(r.perfil).toLowerCase();
        if (perfilStr === 'superadmin' || perfilStr === 'perfil-super-admin') {
          resolvedPerfilId = 'perfil-super-admin';
        } else if (contexto.mapaPerfis && contexto.mapaPerfis.has(r.perfil)) {
          resolvedPerfilId = contexto.mapaPerfis.get(r.perfil);
        }
      }

      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        nome: r.nome || 'Usuário',
        email: r.email,
        senha_hash: r.senha_hash,
        perfil_id: resolvedPerfilId,
        status: r.ativo === 0 ? 'inativo' : 'ativo',
        criado_em: r.criado_em || new Date().toISOString()
      };
    }

    case 'unidades_departamentos':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        nome: r.nome,
        sigla: r.sigla || r.nome?.substring(0, 4).toUpperCase(),
        responsavel: r.responsavel_nome || r.responsavel || null,
        criado_em: r.criado_em || new Date().toISOString()
      };

    case 'veiculos':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        placa: r.placa,
        marca: r.marca || '',
        modelo: r.modelo || '',
        ano: Number(r.ano || r.ano_fabricacao || 2023),
        chassi: r.chassi || r.chassi_renavam || null,
        departamento_id: r.departamento_id ? String(r.departamento_id) : null,
        status_operacional: r.status_operacional || 'disponivel',
        criado_em: r.criado_em || new Date().toISOString()
      };

    case 'dispositivos_rastreador':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        veiculo_id: r.veiculo_id ? String(r.veiculo_id) : null,
        protocolo: r.protocolo || r.protocolo_comunicacao || 'OBD2_ELM327',
        status_conexao: r.status_conexao || (r.status === 'ativo' ? 'conectado' : 'desconectado'),
        ultima_comunicacao: r.ultima_comunicacao || null,
        criado_em: r.criado_em || new Date().toISOString()
      };

    case 'motoristas':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        nome: r.nome || r.nome_completo || 'Condutor',
        cpf: r.cpf,
        cnh_numero: r.cnh_numero || r.cnh || '',
        cnh_categoria: r.cnh_categoria || r.categoria_cnh || 'B',
        status: r.status || (r.ativo === 0 ? 'inativo' : 'ativo'),
        criado_em: r.criado_em || new Date().toISOString()
      };

    case 'sessoes_viatura':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        veiculo_id: String(r.veiculo_id),
        motorista_id: r.motorista_id ? String(r.motorista_id) : null,
        status_sessao: r.status === 'ativo' ? 'em_andamento' : 'encerrada',
        iniciado_em: r.iniciado_em || r.criado_em || new Date().toISOString(),
        encerrado_em: r.finalizado_em || (r.status === 'finalizado' ? (r.criado_em || new Date().toISOString()) : null),
        hodometro_final: r.km_final ? Number(r.km_final) : null,
        distancia_total_km: r.distancia_km ? Number(r.distancia_km) : null,
        distancia_gps_m: r.distancia_gps_m !== null && r.distancia_gps_m !== undefined ? Math.round(Number(r.distancia_gps_m)) : null,
        distancia_obd_m: r.distancia_obd_m !== null && r.distancia_obd_m !== undefined ? Math.round(Number(r.distancia_obd_m)) : null,
        distancia_final_m: r.distancia_final_m !== null && r.distancia_final_m !== undefined ? Math.round(Number(r.distancia_final_m)) : null,
        qualidade_medicao: r.qualidade_medicao || null,
        tempo_movimento_segundos: r.duracao_minutos ? Math.round(Number(r.duracao_minutos) * 60) : 0,
        tempo_parado_segundos: r.tempo_parado_minutos ? Math.round(Number(r.tempo_parado_minutos) * 60) : 0
      };

    case 'parametrizacao_sistema':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        nome_sistema: r.nome_sistema || 'Frotas 360',
        logo_url: r.logo_url || null,
        favicon_url: r.favicon_url || null,
        cor_primaria: r.cor_primaria || '#0284c7',
        cor_secundaria: r.cor_secundaria || '#0ea5e9',
        cor_destaque: r.cor_destaque || '#38bdf8',
        modo_padrao_tema: r.modo_padrao_tema || 'dark',
        tempo_alerta_parada_minutos: Number(r.tempo_alerta_parada_minutos || 10),
        tempo_tolerancia_desligado_minutos: Number(r.tempo_tolerancia_desligado_minutos || 0),
        modo_operacao_corridas: r.modo_operacao_corridas || 'zero_toque',
        atualizado_em: r.atualizado_em || new Date().toISOString()
      };

    case 'eventos_alertas':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        veiculo_id: String(r.veiculo_id),
        tipo_alerta: r.tipo_alerta || r.tipo_evento || 'AVISO',
        mensagem: r.mensagem || r.descricao || 'Alerta operacional',
        severidade: r.severidade || 'media',
        criado_em: r.data_hora || r.criado_em || new Date().toISOString()
      };

    case 'historico_posicoes':
      return {
        id: String(r.id),
        tenant_id: r.tenant_id ? String(r.tenant_id) : 'tenant-pmcv',
        veiculo_id: String(r.veiculo_id),
        sessao_id: r.sessao_id ? String(r.sessao_id) : null,
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        velocidade: Number(r.velocidade || 0),
        ignicao: toBooleanSafe(r.ignicao),
        temperatura_motor: r.temperatura_motor !== null && r.temperatura_motor !== undefined ? Number(r.temperatura_motor) : null,
        rpm: r.rpm !== null && r.rpm !== undefined ? Number(r.rpm) : null,
        tensao_bateria: r.tensao_bateria !== null && r.tensao_bateria !== undefined ? Number(r.tensao_bateria) : null,
        evento_tipo: r.evento_tipo || 'TRACKING',
        criado_em: r.data_hora_gps || r.data_hora_servidor || r.sincronizado_em || new Date().toISOString()
      };

    default:
      return r;
  }
}

// Ordem sequencial estrita respeitando chaves estrangeiras
const ORDEM_MIGRACAO = [
  { tabela: 'tenants', onConflict: 'id' },
  { tabela: 'perfis_acesso', onConflict: 'id' },
  { tabela: 'perfil_permissoes_modulos', onConflict: 'id' },
  { tabela: 'usuarios', onConflict: 'id' },
  { tabela: 'unidades_departamentos', onConflict: 'id' },
  { tabela: 'veiculos', onConflict: 'id' },
  { tabela: 'dispositivos_rastreador', onConflict: 'id' },
  { tabela: 'motoristas', onConflict: 'id' },
  { tabela: 'sessoes_viatura', onConflict: 'id' },
  { tabela: 'parametrizacao_sistema', onConflict: 'id' },
  { tabela: 'eventos_alertas', onConflict: 'id' },
  { tabela: 'historico_posicoes', onConflict: 'id', lote: 500 }
];

async function carregarContextoAuxiliar() {
  const { data: perfis } = await supabase.from('perfis_acesso').select('id, nome_perfil');
  const mapaPerfis = new Map();
  (perfis || []).forEach(p => {
    mapaPerfis.set(p.nome_perfil, p.id);
    mapaPerfis.set(p.id, p.id);
  });
  return { mapaPerfis };
}

async function migrarTabela({ tabela, onConflict = 'id', lote = 100 }, contexto) {
  console.log(`\n⏳ Extraindo dados de [${tabela}] no Cloudflare D1...`);
  
  let registrosD1 = [];
  try {
    registrosD1 = await executeD1Query(`SELECT * FROM ${tabela};`);
  } catch (err) {
    console.warn(`⚠️ Não foi possível ler tabela [${tabela}] no D1: ${err.message}`);
    return;
  }

  if (!registrosD1 || registrosD1.length === 0) {
    console.log(`[MIGRAÇÃO D1 -> SUPABASE] Tabela: ${tabela} | Sucesso: 0 registros inseridos/atualizados.`);
    return;
  }

  console.log(`📦 Encontrados ${registrosD1.length} registros em [${tabela}]. Normalizando e enviando em lotes de ${lote}...`);

  let totalInseridos = 0;
  for (let i = 0; i < registrosD1.length; i += lote) {
    const chunk = registrosD1.slice(i, i + lote).map(r => normalizarRegistro(tabela, r, contexto));

    const { data, error } = await supabase
      .from(tabela)
      .upsert(chunk, { onConflict });

    if (error) {
      console.error(`❌ Erro ao inserir lote ${i} - ${i + chunk.length} na tabela [${tabela}]:`, error.message);
      throw error;
    }

    totalInseridos += chunk.length;
  }

  console.log(`[MIGRAÇÃO D1 -> SUPABASE] Tabela: ${tabela} | Sucesso: ${totalInseridos} registros inseridos/atualizados.`);
}

async function runMigration() {
  console.log('======================================================================');
  console.log('🚀 INICIANDO SINCRONIZAÇÃO HISTÓRICA: CLOUDFLARE D1 -> SUPABASE');
  console.log('======================================================================');

  const inicio = performance.now();

  // Executa tenants e perfis primeiro para montar mapa de referências
  const itemTenants = ORDEM_MIGRACAO.find(i => i.tabela === 'tenants');
  const itemPerfis = ORDEM_MIGRACAO.find(i => i.tabela === 'perfis_acesso');
  await migrarTabela(itemTenants, {});
  await migrarTabela(itemPerfis, {});

  const contexto = await carregarContextoAuxiliar();

  for (const item of ORDEM_MIGRACAO) {
    if (item.tabela === 'tenants' || item.tabela === 'perfis_acesso') continue;
    await migrarTabela(item, contexto);
  }

  const fim = performance.now();
  const tempoSegundos = ((fim - inicio) / 1000).toFixed(2);

  console.log('\n======================================================================');
  console.log(`✅ MIGRAÇÃO HISTÓRICA CONCLUÍDA COM SUCESSO EM ${tempoSegundos}s!`);
  console.log('======================================================================');
}

runMigration().catch((err) => {
  console.error('\n❌ FALHA CRÍTICA DURANTE A MIGRAÇÃO:', err);
  process.exit(1);
});
