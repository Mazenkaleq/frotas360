export const config = {
  runtime: 'edge',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Session-Id, X-Device-Uuid',
};

export default async function handler(req: Request) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: CORS_HEADERS,
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Método não permitido' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
    });
  }

  try {
    const body = await req.json();
    const accountId = process.env.VITE_CF_ACCOUNT_ID || process.env.CF_ACCOUNT_ID || 'd5e4ea15458b723d4eb16956bafcd751';
    const databaseId = process.env.VITE_CF_DATABASE_ID || process.env.CF_DATABASE_ID || '7a6b98fb-625f-4baf-bc2a-f831fb797a32';
    const apiToken = process.env.VITE_CF_API_TOKEN || process.env.CF_API_TOKEN || 'cfat_yDymnqCn8XzVj39hT5dQflEPk4ZHYTi2Jt1u5GJX7dace62a';

    if (!accountId || !databaseId || !apiToken) {
      return new Response(
        JSON.stringify({ error: 'Credenciais Cloudflare D1 ausentes no servidor da Vercel.' }),
        { status: 500, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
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

    // Endpoint para migrações seguras e aditivas
    if (body.action === 'executarMigracoes') {
      const migracoes = [
        "ALTER TABLE veiculos ADD COLUMN tipo_combustivel TEXT DEFAULT 'gasolina';",
        "ALTER TABLE veiculos ADD COLUMN consumo_medio_kml REAL DEFAULT 12.0;",
        "ALTER TABLE veiculos ADD COLUMN preco_combustivel_atual REAL DEFAULT 5.89;",
        "ALTER TABLE tenants ADD COLUMN tempo_min_parada_min INTEGER DEFAULT 3;",
        "ALTER TABLE tenants ADD COLUMN raio_parada_metros INTEGER DEFAULT 25;",
        "ALTER TABLE tenants ADD COLUMN velocidade_parado_kmh REAL DEFAULT 2.0;"
      ];

      const resMigracoes = [];
      for (const sql of migracoes) {
        try {
          const res = await executarNoD1({ sql });
          resMigracoes.push({ sql, res });
        } catch (e: any) {
          resMigracoes.push({ sql, error: e?.message });
        }
      }

      return new Response(JSON.stringify({ success: true, result: resMigracoes }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }

    // 1. Endpoint dedicado para telemetria em tempo real (UPDATE veiculos + INSERT historico_posicoes)
    if (body.action === 'enviarTelemetriaPosicao') {
      const {
        veiculo_id,
        sessao_id,
        motorista_id,
        latitude,
        longitude,
        velocidade = 0,
        rumo = 0,
        ignicao = 1,
        rpm = 0,
        tensao_bateria = null,
        temperatura_motor = null,
        status_operacional,
        odometro_km = null,
        gravar_historico
      } = body;

      const velFinal = Number(velocidade) < 3.5 ? 0 : Number(velocidade);
      const statusFinal = status_operacional || (velFinal >= 3.5 ? 'em_transito' : 'parado_ligado');
      const deveGravarHistorico = gravar_historico !== undefined ? Boolean(gravar_historico) : (velFinal >= 3.5);

      // 1. Assegura que o dispositivo do veículo existe em dispositivos_rastreador para satisfazer a FK (com modelo_aparelho NOT NULL)
      await executarNoD1({
        sql: `
          INSERT INTO dispositivos_rastreador (
            id,
            tenant_id,
            veiculo_id,
            imei,
            modelo_aparelho,
            modelo_hardware,
            tipo_fonte,
            status,
            status_conexao,
            criado_em
          )
          SELECT 
            v.dispositivo_id,
            v.tenant_id,
            v.id,
            COALESCE('IMEI-' || substr(v.id, 1, 8), 'IMEI-OBD-01'),
            'OBD2 Bluetooth SPP',
            'ELM327 Dual Board',
            'obd2',
            'ativo',
            'online',
            datetime('now')
          FROM veiculos v
          WHERE v.id = ? AND v.dispositivo_id IS NOT NULL
          ON CONFLICT(id) DO UPDATE SET
            status_conexao = 'online',
            ultima_comunicacao = datetime('now');
        `,
        params: [String(veiculo_id)]
      });

      // 2. Atualiza os dados em tempo real da viatura na tabela veiculos
      const sqlVeiculo = `
        UPDATE veiculos SET
          ultima_latitude = ?,
          ultima_longitude = ?,
          ultima_velocidade = ?,
          ultimo_rpm = ?,
          ultima_tensao_bateria = COALESCE(?, ultima_tensao_bateria),
          ultima_temperatura_motor = COALESCE(?, ultima_temperatura_motor),
          ultima_ignicao = ?,
          ultimo_rumo = ?,
          status_operacional = ?,
          motorista_id = COALESCE(?, motorista_id),
          ultimo_odometro = COALESCE(?, ultimo_odometro),
          ultima_atualizacao = datetime('now'),
          sincronizado_em = datetime('now')
        WHERE id = ?;
      `;
      const paramsVeiculo = [
        Number(latitude),
        Number(longitude),
        velFinal,
        Math.round(Number(rpm || 0)),
        tensao_bateria !== undefined && tensao_bateria !== null ? Number(Number(tensao_bateria).toFixed(1)) : null,
        temperatura_motor !== undefined && temperatura_motor !== null ? Math.round(Number(temperatura_motor)) : null,
        Number(ignicao !== undefined ? ignicao : 1) ? 1 : 0,
        Math.round(Number(rumo || 0)),
        statusFinal,
        motorista_id ? String(motorista_id) : null,
        odometro_km !== undefined && odometro_km !== null ? Number(Number(odometro_km).toFixed(2)) : null,
        String(veiculo_id)
      ];

      const queries: Promise<any>[] = [
        executarNoD1({ sql: sqlVeiculo, params: paramsVeiculo })
      ];

      // 3. Insere o ponto no historico_posicoes herdando tenant_id e dispositivo_id oficiais da viatura
      if (deveGravarHistorico) {
        let dadosExtras = null;
        if (body.dados_extras_json) {
          dadosExtras = typeof body.dados_extras_json === 'string'
            ? body.dados_extras_json
            : JSON.stringify(body.dados_extras_json);
        } else if (body.nivel_combustivel !== undefined && body.nivel_combustivel !== null) {
          dadosExtras = JSON.stringify({ nivel_combustivel: Number(body.nivel_combustivel) });
        }

        const sqlHistorico = `
          INSERT INTO historico_posicoes (
            tenant_id,
            veiculo_id,
            dispositivo_id,
            motorista_id,
            sessao_id,
            latitude,
            longitude,
            velocidade,
            rumo,
            ignicao,
            rpm,
            temperatura_motor,
            tensao_bateria,
            odometro_km,
            dados_extras_json,
            data_hora_gps,
            data_hora_servidor,
            sincronizado_em
          )
          SELECT
            v.tenant_id,
            v.id,
            v.dispositivo_id,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            datetime('now'),
            datetime('now'),
            datetime('now')
          FROM veiculos v
          WHERE v.id = ?;
        `;

        const paramsHistorico = [
          motorista_id ? String(motorista_id) : null,
          sessao_id ? String(sessao_id) : null,
          Number(latitude),
          Number(longitude),
          velFinal,
          Math.round(Number(rumo || 0)),
          Number(ignicao !== undefined ? ignicao : 1) ? 1 : 0,
          rpm !== undefined && rpm !== null ? Math.round(Number(rpm)) : null,
          temperatura_motor !== undefined && temperatura_motor !== null ? Math.round(Number(temperatura_motor)) : null,
          tensao_bateria !== undefined && tensao_bateria !== null ? Number(Number(tensao_bateria).toFixed(1)) : null,
          odometro_km !== undefined && odometro_km !== null ? Number(Number(odometro_km).toFixed(2)) : null,
          dadosExtras,
          String(veiculo_id)
        ];

        queries.push(executarNoD1({ sql: sqlHistorico, params: paramsHistorico }));
      }

      const results = await Promise.all(queries);

      return new Response(JSON.stringify({ success: true, result: results }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }

    // 2. Endpoint dedicado para encerramento de turno (UPDATE veiculos + UPDATE sessoes_viatura)
    if (body.action === 'encerrarTurnoCondutor') {
      const {
        veiculo_id,
        sessao_id,
        destino_nome,
        destino_lat,
        destino_lng,
        km_final,
        distancia_km,
        distancia_gps_m,
        distancia_obd_m,
        distancia_final_m,
        qualidade_medicao,
        duracao_minutos,
        consumo_medio_kml,
        velocidade_maxima,
        temp_motor_max,
        rpm_maximo,
        tensao_bateria_min,
        trajeto_polilinha
      } = body;

      const sqlVeiculo = `
        UPDATE veiculos SET
          motorista_id = NULL,
          motorista_padrao_id = NULL,
          motorista_ativo_id = NULL,
          motorista_ativo_nome = NULL,
          turno_iniciado_em = NULL,
          ultima_ignicao = 0,
          ultima_velocidade = 0,
          ultimo_rpm = 0,
          status_operacional = 'disponivel',
          status = 'ativo',
          ultima_atualizacao = datetime('now'),
          sincronizado_em = datetime('now')
        WHERE id = ?;
      `;
      const paramsVeiculo = [String(veiculo_id)];

      const distKmCalculada = distancia_final_m !== undefined && distancia_final_m !== null
        ? Number((Number(distancia_final_m) / 1000).toFixed(2))
        : (distancia_km ? Number(distancia_km) : null);

      const sqlSessao = `
        UPDATE sessoes_viatura SET
          finalizado_em = datetime('now'),
          status = 'finalizado',
          destino_nome = COALESCE(?, destino_nome),
          destino_lat = COALESCE(?, destino_lat),
          destino_lng = COALESCE(?, destino_lng),
          km_final = COALESCE(?, km_final),
          distancia_km = COALESCE(?, distancia_km),
          duracao_minutos = COALESCE(?, duracao_minutos),
          consumo_medio_kml = COALESCE(?, consumo_medio_kml),
          velocidade_maxima = COALESCE(?, velocidade_maxima),
          temp_motor_max = COALESCE(?, temp_motor_max),
          rpm_maximo = COALESCE(?, rpm_maximo),
          tensao_bateria_min = COALESCE(?, tensao_bateria_min),
          trajeto_polilinha = COALESCE(?, trajeto_polilinha),
          distancia_gps_m = COALESCE(?, distancia_gps_m),
          distancia_obd_m = COALESCE(?, distancia_obd_m),
          distancia_final_m = COALESCE(?, distancia_final_m),
          qualidade_medicao = COALESCE(?, qualidade_medicao),
          expurgo_status = 'consolidado'
        WHERE (id = ? OR (veiculo_id = ? AND (status = 'ativo' OR status = 'em_andamento')));
      `;
      const paramsSessao = [
        destino_nome || null,
        destino_lat ? Number(destino_lat) : null,
        destino_lng ? Number(destino_lng) : null,
        km_final ? Number(km_final) : null,
        distKmCalculada,
        duracao_minutos ? Number(duracao_minutos) : null,
        consumo_medio_kml ? Number(consumo_medio_kml) : null,
        velocidade_maxima ? Number(velocidade_maxima) : null,
        temp_motor_max ? Number(temp_motor_max) : null,
        rpm_maximo ? Number(rpm_maximo) : null,
        tensao_bateria_min ? Number(tensao_bateria_min) : null,
        trajeto_polilinha || null,
        distancia_gps_m !== undefined && distancia_gps_m !== null ? Math.round(Number(distancia_gps_m)) : null,
        distancia_obd_m !== undefined && distancia_obd_m !== null ? Math.round(Number(distancia_obd_m)) : null,
        distancia_final_m !== undefined && distancia_final_m !== null ? Math.round(Number(distancia_final_m)) : null,
        qualidade_medicao || null,
        sessao_id ? String(sessao_id) : '---',
        String(veiculo_id)
      ];

      const [resVeiculo, resSessao] = await Promise.all([
        executarNoD1({ sql: sqlVeiculo, params: paramsVeiculo }),
        executarNoD1({ sql: sqlSessao, params: paramsSessao })
      ]);

      return new Response(JSON.stringify({ success: true, result: [resVeiculo, resSessao] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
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
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }

    // 4. Execução padrão de consulta única ({ sql, params })
    const data = await executarNoD1(body);
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        ...CORS_HEADERS,
      },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || 'Erro interno no proxy D1' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
    });
  }
}
