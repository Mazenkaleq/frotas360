export const config = {
  runtime: 'edge',
};

export default async function handler(req: Request) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Session-Id, X-Device-Uuid',
      },
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Método não permitido' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await req.json();
    const accountId = process.env.VITE_CF_ACCOUNT_ID || process.env.CF_ACCOUNT_ID;
    const databaseId = process.env.VITE_CF_DATABASE_ID || process.env.CF_DATABASE_ID;
    const apiToken = process.env.VITE_CF_API_TOKEN || process.env.CF_API_TOKEN;

    if (!accountId || !databaseId || !apiToken) {
      return new Response(
        JSON.stringify({ error: 'Credenciais Cloudflare D1 ausentes no servidor da Vercel.' }),
        { status: 500, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } }
      );
    }

    const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

    const executarNoD1 = async (payload: { sql: string; params?: any[] }) => {
      const resp = await fetch(cfUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      return await resp.json();
    };

    // 1. Endpoint dedicado para telemetria em tempo real (UPDATE veiculos + INSERT historico_posicoes)
    if (body.action === 'enviarTelemetriaPosicao') {
      const {
        veiculo_id,
        tenant_id,
        dispositivo_id,
        device_uuid,
        sessao_id,
        motorista_id,
        latitude,
        longitude,
        velocidade = 0,
        rumo = 0,
        ignicao = 1,
        status_operacional = (velocidade >= 2 ? 'em_transito' : 'parado_ligado'),
        gravar_historico
      } = body;

      const deveGravarHistorico = gravar_historico !== undefined
        ? Boolean(gravar_historico)
        : (Number(velocidade) >= 1);

      const dispositivoFinal = String(dispositivo_id || device_uuid || 'app-apk-nativo');

      const sqlVeiculo = `
        UPDATE veiculos SET
          ultima_latitude = ?,
          ultima_longitude = ?,
          ultima_velocidade = ?,
          ultimo_rumo = ?,
          ultima_ignicao = ?,
          status_operacional = ?,
          motorista_id = ?,
          ultima_atualizacao = datetime('now')
        WHERE id = ?;
      `;
      const paramsVeiculo = [
        Number(latitude),
        Number(longitude),
        Number(velocidade),
        Number(rumo),
        Number(ignicao !== undefined ? ignicao : 1),
        status_operacional,
        motorista_id ? String(motorista_id) : null,
        String(veiculo_id)
      ];

      const queries: Promise<any>[] = [
        executarNoD1({ sql: sqlVeiculo, params: paramsVeiculo })
      ];

      // Só insere no histórico se houver deslocamento real ou solicitado (filtro inteligente)
      if (deveGravarHistorico) {
        const sqlHistorico = `
          INSERT INTO historico_posicoes (
            tenant_id, veiculo_id, dispositivo_id, motorista_id, sessao_id,
            latitude, longitude, velocidade, rumo, ignicao,
            data_hora_gps, data_hora_servidor, sincronizado_em
          ) VALUES (
            COALESCE(?, (SELECT tenant_id FROM veiculos WHERE id = ?), 'tenant-pmcv'),
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            datetime('now'), datetime('now'), datetime('now')
          );
        `;
        const paramsHistorico = [
          tenant_id ? String(tenant_id) : null,
          String(veiculo_id),
          String(veiculo_id),
          dispositivoFinal,
          motorista_id ? String(motorista_id) : null,
          sessao_id ? String(sessao_id) : null,
          Number(latitude),
          Number(longitude),
          Number(velocidade),
          Number(rumo),
          Number(ignicao !== undefined ? ignicao : 1)
        ];
        queries.push(executarNoD1({ sql: sqlHistorico, params: paramsHistorico }));
      }

      const results = await Promise.all(queries);

      return new Response(JSON.stringify({ success: true, result: results }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    // 2. Endpoint dedicado para encerramento de turno (UPDATE veiculos + UPDATE sessoes_viatura)
    if (body.action === 'encerrarTurnoCondutor') {
      const { veiculo_id } = body;

      const sqlVeiculo = `
        UPDATE veiculos SET
          motorista_id = NULL,
          motorista_padrao_id = NULL,
          motorista_ativo_id = NULL,
          motorista_ativo_nome = NULL,
          turno_iniciado_em = NULL,
          ultima_ignicao = 0,
          ultima_velocidade = 0,
          status_operacional = 'disponivel',
          status = 'ativo',
          ultima_atualizacao = datetime('now'),
          sincronizado_em = datetime('now')
        WHERE id = ?;
      `;
      const paramsVeiculo = [String(veiculo_id)];

      const sqlSessao = `
        UPDATE sessoes_viatura SET
          finalizado_em = datetime('now'),
          status = 'finalizado'
        WHERE veiculo_id = ? AND status = 'ativo';
      `;
      const paramsSessao = [String(veiculo_id)];

      const [resVeiculo, resSessao] = await Promise.all([
        executarNoD1({ sql: sqlVeiculo, params: paramsVeiculo }),
        executarNoD1({ sql: sqlSessao, params: paramsSessao })
      ]);

      return new Response(JSON.stringify({ success: true, result: [resVeiculo, resSessao] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    // 3. Suporte robusto a lote de statements (Array de { sql, params })
    if (Array.isArray(body)) {
      const results = [];
      for (const item of body) {
        const itemRes = await executarNoD1(item);
        results.push(itemRes);
      }
      return new Response(JSON.stringify({ success: true, result: results }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    // 4. Execução padrão de consulta única ({ sql, params })
    const data = await executarNoD1(body);
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || 'Erro interno no proxy D1' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    });
  }
}
