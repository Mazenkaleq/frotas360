import net from 'net';
import { createClient } from '@supabase/supabase-js';

// Configuração do Supabase a partir de variáveis de ambiente ou fallback padrão do projeto
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://odkbbkaxvjuyvjvxlyvd.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9ka2Jia2F4dmp1eXZqdnhseXZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDMwMzQ3OTksImV4cCI6MjA1ODYxMDc5OX0.eKqU5qEwTszKj1Ew5_8G_kM_2N7E4F9s4B9g2A0z3Vw';
const TCP_PORT = parseInt(process.env.TCP_PORT || process.env.PORT || '8800', 10);

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false }
});

console.log(`[H02_SERVER] Inicializando Receptor TCP H02 na porta ${TCP_PORT}...`);

/**
 * Converte coordenada NMEA (DDMM.MMMM ou DDDMM.MMMM) para Graus Decimais
 */
function nmeaToDecimal(nmeaStr, hemisphere) {
  if (!nmeaStr) return null;
  const num = parseFloat(nmeaStr);
  if (isNaN(num)) return null;

  // DDMM.MMMM (Latitude: 2 dígitos graus) ou DDDMM.MMMM (Longitude: 3 dígitos graus)
  const isLon = (hemisphere === 'E' || hemisphere === 'W' || nmeaStr.indexOf('.') === 5);
  const degLength = isLon ? 3 : 2;
  const deg = parseInt(nmeaStr.slice(0, degLength), 10);
  const min = parseFloat(nmeaStr.slice(degLength));
  let dec = deg + (min / 60);

  if (hemisphere === 'S' || hemisphere === 'W') {
    dec = -dec;
  }
  return parseFloat(dec.toFixed(6));
}

/**
 * Decodifica pacote padrão H02 (SinoTrack ST-902L / Coban / GPS-103)
 * Formato Típico:
 * *HQ,ID,V1,HHMMSS,A/V,Lat,N/S,Lon,E/W,Speed,Heading,DDMMYY,VehicleState#
 * Exemplo:
 * *HQ,9171234567,V1,142530,A,2334.1234,S,04638.5678,W,045.2,180,271126,FFFFFBFF#
 */
function parseH02Packet(raw) {
  const str = raw.trim();
  if (!str.startsWith('*') || !str.endsWith('#')) {
    return null;
  }

  const payload = str.slice(1, -1);
  const parts = payload.split(',');
  if (parts.length < 11) {
    return null;
  }

  const prefix = parts[0]; // HQ
  const id = parts[1]; // IMEI ou ID do rastreador
  const cmd = parts[2]; // V1 (dados de localização)

  if (cmd !== 'V1') {
    return { id, isHeartbeat: true };
  }

  const timeStr = parts[3]; // HHMMSS
  const validStatus = parts[4]; // A = válido, V = inválido
  const latStr = parts[5];
  const latHemi = parts[6]; // N ou S
  const lonStr = parts[7];
  const lonHemi = parts[8]; // E ou W
  const speedKnots = parseFloat(parts[9]) || 0; // nós
  const heading = parseFloat(parts[10]) || 0;
  const dateStr = parts[11]; // DDMMYY
  const statusHex = parts[12] || '';

  // Converte velocidade de nós para km/h (1 nó = 1.852 km/h)
  const speedKmh = parseFloat((speedKnots * 1.852).toFixed(1));

  // Converte NMEA para decimal
  const latitude = nmeaToDecimal(latStr, latHemi);
  const longitude = nmeaToDecimal(lonStr, lonHemi);

  // Validação de data/hora UTC
  let capturadoEm = new Date().toISOString();
  if (timeStr && dateStr && timeStr.length >= 6 && dateStr.length >= 6) {
    try {
      const dia = parseInt(dateStr.slice(0, 2), 10);
      const mes = parseInt(dateStr.slice(2, 4), 10) - 1;
      const ano = 2000 + parseInt(dateStr.slice(4, 6), 10);
      const hora = parseInt(timeStr.slice(0, 2), 10);
      const min = parseInt(timeStr.slice(2, 4), 10);
      const seg = parseInt(timeStr.slice(4, 6), 10);
      const d = new Date(Date.UTC(ano, mes, dia, hora, min, seg));
      if (!isNaN(d.getTime())) {
        capturadoEm = d.toISOString();
      }
    } catch (e) {
      // Fallback para now
    }
  }

  // Decodifica ignição a partir do statusHex ou da velocidade
  // No H02, a ignição frequentemente reside no bit do status ou pode ser inferida (se speed > 3 km/h ou status de ACC)
  let ignicao = speedKmh >= 3;
  if (statusHex && statusHex.length >= 8) {
    // Exemplo de máscara ACC comum em H02
    try {
      const mask = parseInt(statusHex, 16);
      ignicao = (mask & 0x400) !== 0 || speedKmh >= 3;
    } catch {}
  }

  return {
    id,
    isValid: validStatus === 'A',
    latitude,
    longitude,
    velocidade: speedKmh,
    rumo: heading,
    ignicao,
    capturadoEm
  };
}

// Cache local de veículos resolvidos por IMEI/ID para alto desempenho
const veiculoCache = new Map();

async function resolverVeiculoPorImei(rawId) {
  if (!rawId) return null;
  const imeiPuro = String(rawId).trim();
  const imeiObd = imeiPuro.startsWith('OBD-') ? imeiPuro : `OBD-${imeiPuro}`;

  const cacheKey = imeiPuro;
  if (veiculoCache.has(cacheKey)) {
    return veiculoCache.get(cacheKey);
  }

  try {
    // 1. Busca na tabela veiculos pelas colunas onde o IMEI/ID do rastreador ou identificador é gravado
    // (dispositivo_id, numero_patrimonio, patrimonio_numero, imei caso coluna direta exista)
    const orFilterVeiculos = `dispositivo_id.eq.${imeiPuro},dispositivo_id.eq.${imeiObd},numero_patrimonio.eq.${imeiPuro},numero_patrimonio.eq.${imeiObd},patrimonio_numero.eq.${imeiPuro},patrimonio_numero.eq.${imeiObd}`;
    
    const { data: veiculos, error } = await supabase
      .from('veiculos')
      .select('id, tenant_id, placa, modelo, status_operacional, odometro_km, dispositivo_id, motorista_id, motorista_padrao_id, viatura_compartilhada, uso_compartilhado')
      .or(orFilterVeiculos)
      .limit(1);

    if (!error && veiculos && veiculos.length > 0) {
      veiculoCache.set(cacheKey, veiculos[0]);
      return veiculos[0];
    }

    // 2. Busca na tabela dispositivos_rastreador (onde CadastrarVeiculoModal e supabaseApi gravam imei e id)
    const orFilterDisp = `imei.eq.${imeiPuro},imei.eq.${imeiObd},id.eq.${imeiPuro},id.eq.${imeiObd}`;
    const { data: disps, error: dispErr } = await supabase
      .from('dispositivos_rastreador')
      .select('id, veiculo_id, tenant_id, imei')
      .or(orFilterDisp)
      .limit(1);

    if (!dispErr && disps && disps.length > 0 && disps[0].veiculo_id) {
      const vId = disps[0].veiculo_id;
      const { data: vList } = await supabase
        .from('veiculos')
        .select('id, tenant_id, placa, modelo, status_operacional, odometro_km, dispositivo_id, motorista_id, motorista_padrao_id, viatura_compartilhada, uso_compartilhado')
        .eq('id', vId)
        .limit(1);

      if (vList && vList.length > 0) {
        veiculoCache.set(cacheKey, vList[0]);
        return vList[0];
      }
    }
  } catch (err) {
    console.error(`[H02_SERVER] Erro ao consultar veículo por IMEI ${imeiPuro}:`, err.message);
  }

  return null;
}

const server = net.createServer((socket) => {
  const remoteAddr = `${socket.remoteAddress}:${socket.remotePort}`;
  console.log(`[H02_SERVER] Conexão recebida de ${remoteAddr}`);

  let buffer = '';

  socket.on('data', async (chunk) => {
    buffer += chunk.toString('ascii');

    // Pacotes H02 são delimitados por '#'
    while (buffer.includes('#')) {
      const endIdx = buffer.indexOf('#');
      const rawPacket = buffer.slice(0, endIdx + 1);
      buffer = buffer.slice(endIdx + 1);

      const parsed = parseH02Packet(rawPacket);
      if (!parsed) continue;

      console.log(`[H02_SERVER] Pacote recebido de ID: ${parsed.id} | Valido: ${parsed.isValid}`);

      // Responde confirmação (ACK) se aplicável
      // ST-902L aceita ou mantém conexão sem exigência de ACK obrigatório para V1

      if (!parsed.isValid || parsed.latitude === null || parsed.longitude === null) {
        continue;
      }

      const veiculo = await resolverVeiculoPorImei(parsed.id);
      if (!veiculo) {
        console.warn(`[H02_SERVER] Veículo não encontrado para o IMEI/ID: ${parsed.id}`);
        continue;
      }

      const statusOp = parsed.velocidade >= 3.5 ? 'em_transito' : (parsed.ignicao ? 'parado_ligado' : 'desligado');

      // Resolução de motorista/sessão:
      // Se não for viatura compartilhada e possuir motorista padrão, associa ao motorista
      const ehCompartilhada = veiculo.viatura_compartilhada === 1 ||
                              veiculo.viatura_compartilhada === true ||
                              veiculo.uso_compartilhado === 1 ||
                              veiculo.uso_compartilhado === true;

      let motoristaIdResolvido = null;
      let sessaoIdResolvida = null;

      if (!ehCompartilhada) {
        motoristaIdResolvido = veiculo.motorista_padrao_id || veiculo.motorista_id || null;
      } else {
        // Se for compartilhada, busca sessão ativa de turno aberta para a viatura (sem interromper gravação na placa caso não haja agente ativo)
        try {
          const { data: sessoesAtivas } = await supabase
            .from('sessoes_viatura')
            .select('id, motorista_id')
            .eq('veiculo_id', veiculo.id)
            .in('status_sessao', ['ativa', 'em_andamento', 'aberta'])
            .order('iniciado_em', { ascending: false })
            .limit(1);

          if (sessoesAtivas && sessoesAtivas.length > 0) {
            sessaoIdResolvida = sessoesAtivas[0].id;
            motoristaIdResolvido = sessoesAtivas[0].motorista_id || null;
          }
        } catch (eSess) {
          // Mantém null em caso de indisponibilidade momentânea, gravando continuamente na placa
        }
      }

      // 1. Insere em historico_posicoes com evento_tipo OBD2_4G_TCP
      const posRow = {
        tenant_id: veiculo.tenant_id,
        veiculo_id: veiculo.id,
        motorista_id: motoristaIdResolvido ? String(motoristaIdResolvido) : null,
        sessao_id: sessaoIdResolvida ? String(sessaoIdResolvida) : null,
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        velocidade: parsed.velocidade,
        rumo: parsed.rumo,
        ignicao: parsed.ignicao,
        evento_tipo: 'OBD2_4G_TCP',
        capturado_em: parsed.capturadoEm,
        criado_em: new Date().toISOString()
      };

      const { error: insErr } = await supabase.from('historico_posicoes').insert([posRow]);
      if (insErr) {
        console.error('[H02_SERVER] Falha ao inserir em historico_posicoes:', insErr.message);
      } else {
        console.log(`[H02_SERVER] Posição registrada para Viatura ${veiculo.placa} (${veiculo.id}) em ${parsed.capturadoEm}`);
      }

      // 2. Atualiza snapshot do veículo em tempo real
      await supabase
        .from('veiculos')
        .update({
          ultima_latitude: parsed.latitude,
          ultima_longitude: parsed.longitude,
          ultima_velocidade: parsed.velocidade,
          ultimo_rumo: parsed.rumo,
          ultima_ignicao: parsed.ignicao ? 1 : 0,
          status_operacional: statusOp,
          ultima_atualizacao: new Date().toISOString()
        })
        .eq('id', veiculo.id);
    }
  });

  socket.on('error', (err) => {
    console.warn(`[H02_SERVER] Erro no socket (${remoteAddr}):`, err.message);
  });

  socket.on('close', () => {
    console.log(`[H02_SERVER] Conexão encerrada: ${remoteAddr}`);
  });
});

server.listen(TCP_PORT, '0.0.0.0', () => {
  console.log(`🚀 [H02_SERVER] Servidor TCP H02 rodando em 0.0.0.0:${TCP_PORT}`);
});
