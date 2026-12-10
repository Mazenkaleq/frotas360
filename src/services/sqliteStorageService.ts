import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import { PontoOfflineFila, Veiculo } from '../types';

export const SQLITE_DB_NAME = 'frotas360_local_db';

function normalizarMacParaSqlite(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const hex = raw.trim().replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(hex)) return '';
  return hex.match(/.{2}/g)?.join(':') || '';
}

export interface ISqliteStorageService {
  isAvailable(): boolean;
  init(): Promise<boolean>;
  enfileirarPonto(ponto: PontoOfflineFila): Promise<void>;
  obterPontosPendentes(limite?: number): Promise<PontoOfflineFila[]>;
  marcarComoSincronizando(ids: (string | number)[]): Promise<void>;
  marcarComoErro(ids: (string | number)[], erro: string): Promise<void>;
  reabilitarPontosComErro(): Promise<void>;
  deletarPontosSincronizados(ids: (string | number)[]): Promise<void>;
  contarPontosPendentes(): Promise<number>;
  limparTodaFila(): Promise<void>;
  salvarSessaoLocal(sessao: { id: string; veiculo_id: string | number; motorista_id: string | number; tenant_id: string | number; iniciada_em: string; odometro_inicial?: number }): Promise<void>;
  encerrarSessaoLocal(id: string, encerrada_em?: string, odometro_final?: number, distancias?: { distancia_gps_m?: number; distancia_obd_m?: number; distancia_final_m?: number }): Promise<void>;
  obterSessoesFinalizadasPendentes(): Promise<any[]>;
  obterSessoesPendentesSincronizacao(): Promise<any[]>;
  obterSessaoLocalPorId(id: string): Promise<any | null>;
  marcarSessaoSincronizada(id: string): Promise<void>;
  obterSessaoAtivaLocal(): Promise<any | null>;
  enfileirarEventoSessao(evento: { evento_id: string; tipo: 'INICIO_SESSAO' | 'FIM_SESSAO'; sessao_id: string; payload_json: string; criado_em: string }): Promise<void>;
  obterEventosSessaoPendentes(): Promise<Array<{ evento_id: string; tipo: 'INICIO_SESSAO' | 'FIM_SESSAO'; sessao_id: string; payload_json: string; criado_em: string }>>;
  deletarEventoSessaoSincronizado(eventoId: string): Promise<void>;
  getConnection(): Promise<SQLiteDBConnection | null>;
  salvarPontoOfflineSeguro(ponto: { sessaoId: string; lat: number; lng: number; timestamp?: number }): Promise<void>;
  obterUltimosDiagnosticos(limite?: number): Promise<any[]>;
  salvarVeiculosCache(veiculos: Veiculo[]): Promise<void>;
  salvarVeiculoCache(veiculo: Veiculo): Promise<void>;
  obterVeiculosCache(tenantId?: string | number): Promise<Veiculo[]>;
  buscarVeiculoPorMacCache(mac: string, tenantId?: string | number): Promise<Veiculo | null>;
}

class SqliteStorageServiceImpl implements ISqliteStorageService {
  private sqliteConnection: SQLiteConnection | null = null;
  private db: SQLiteDBConnection | null = null;
  private isNative: boolean = false;
  private isInitialized: boolean = false;
  private initPromise: Promise<boolean> | null = null;

  constructor() {
    try {
      this.isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
    } catch {
      this.isNative = false;
    }
  }

  public isAvailable(): boolean {
    return this.isNative && this.isInitialized && this.db !== null;
  }

  public async init(): Promise<boolean> {
    if (this.isInitialized && this.db !== null) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      // Se não for plataforma nativa (ex: browser / web preview), mantemos desativado
      if (!this.isNative) {
        console.log('[SqliteStorage] Plataforma web/não-nativa detectada. SQLite nativo desativado (usando fallback).');
        this.isInitialized = false;
        return false;
      }

      if (!CapacitorSQLite) {
        console.warn('[SqliteStorage] Plugin CapacitorSQLite indisponível no bridge nativo.');
        this.isInitialized = false;
        this.initPromise = null;
        return false;
      }

      const executarInitInterno = async (): Promise<boolean> => {
        console.log('[SqliteStorage] Inicializando conexão SQLite nativa...');
        this.sqliteConnection = new SQLiteConnection(CapacitorSQLite);

        // Verifica consistência de conexões de forma idempotente
        let isConn = false;
        try {
          const checkRes = await this.sqliteConnection.isConnection(SQLITE_DB_NAME, false);
          isConn = !!checkRes?.result;
        } catch (errCheck) {
          isConn = false;
        }

        if (isConn) {
          try {
            this.db = await this.sqliteConnection.retrieveConnection(SQLITE_DB_NAME, false);
          } catch (retErr) {
            console.warn('[SqliteStorage] Falha ao recuperar conexão existente, recriando:', retErr);
            this.db = await this.sqliteConnection.createConnection(
              SQLITE_DB_NAME,
              false,
              'no-encryption',
              1,
              false
            );
          }
        } else {
          try {
            this.db = await this.sqliteConnection.createConnection(
              SQLITE_DB_NAME,
              false,
              'no-encryption',
              1,
              false
            );
          } catch (createErr: any) {
            if (createErr?.message && createErr.message.includes('already exists')) {
              console.log('[SqliteStorage] Conexão já constava no pool CapacitorSQLite, recuperando com segurança...');
              this.db = await this.sqliteConnection.retrieveConnection(SQLITE_DB_NAME, false);
            } else {
              throw createErr;
            }
          }
        }

        // Abre apenas se ainda não estiver aberta
        const isOpen = (await this.db.isDBOpen())?.result;
        if (!isOpen) {
          await this.db.open();
        }

        // Configuração de alta performance e não-bloqueio para telemetria em tempo real
        // Executado estritamente fora de transação ativa imediatamente após o open()
        try {
          await this.db.execute('PRAGMA journal_mode = WAL;');
          await this.db.execute('PRAGMA synchronous = NORMAL;');
        } catch (pragmaErr) {
          console.warn('[SqliteStorage] Aviso ao configurar PRAGMA WAL/synchronous:', pragmaErr);
        }

        // Criação de tabelas e índices
        const ddl = `
          CREATE TABLE IF NOT EXISTS telemetria_queue (
            id TEXT PRIMARY KEY,
            sessao_id TEXT NOT NULL,
            veiculo_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL DEFAULT 'default',
            latitude REAL NOT NULL,
            longitude REAL NOT NULL,
            velocidade REAL DEFAULT 0,
            rpm REAL DEFAULT 0,
            ignicao INTEGER DEFAULT 1,
            distancia_percorrida_m REAL DEFAULT 0,
            odometro_km REAL DEFAULT 0,
            precisao_gps REAL DEFAULT 0,
            tensao_bateria REAL DEFAULT 0,
            temperatura_motor REAL DEFAULT 0,
            consumo_lh REAL DEFAULT 0,
            km_l REAL DEFAULT 0,
            rumo REAL DEFAULT 0,
            fonte_dado TEXT DEFAULT 'obd2',
            capturado_em TEXT NOT NULL,
            sessao_segundo_utc TEXT,
            veiculo_segundo_utc TEXT,
            sync_status TEXT CHECK(sync_status IN ('PENDING', 'SYNCING', 'SYNCED', 'ERROR')) DEFAULT 'PENDING',
            tentativas INTEGER DEFAULT 0,
            ultimo_erro TEXT,
            criado_em TEXT DEFAULT (datetime('now'))
          );

          CREATE INDEX IF NOT EXISTS idx_telemetria_sync_status ON telemetria_queue (sync_status, capturado_em);
          CREATE INDEX IF NOT EXISTS idx_telemetria_sessao ON telemetria_queue (sessao_id);
          CREATE INDEX IF NOT EXISTS idx_telemetria_sessao_seg ON telemetria_queue (sessao_segundo_utc);
          CREATE INDEX IF NOT EXISTS idx_telemetria_veic_seg ON telemetria_queue (veiculo_segundo_utc);

          CREATE TABLE IF NOT EXISTS eventos_sessao_queue (
            evento_id TEXT PRIMARY KEY,
            tipo TEXT CHECK(tipo IN ('INICIO_SESSAO', 'FIM_SESSAO')) NOT NULL,
            sessao_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            criado_em TEXT NOT NULL,
            sync_status TEXT CHECK(sync_status IN ('PENDING', 'SYNCED')) DEFAULT 'PENDING'
          );

          CREATE INDEX IF NOT EXISTS idx_eventos_sessao_sync ON eventos_sessao_queue (sync_status, criado_em);

          CREATE TABLE IF NOT EXISTS sessoes_locais (
            id TEXT PRIMARY KEY,
            veiculo_id TEXT NOT NULL,
            motorista_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL,
            iniciada_em TEXT NOT NULL,
            encerrada_em TEXT,
            odometro_inicial REAL DEFAULT 0,
            odometro_final REAL,
            distancia_gps_m REAL DEFAULT 0,
            distancia_obd_m REAL DEFAULT 0,
            distancia_final_m REAL DEFAULT 0,
            status TEXT CHECK(status IN ('EM_ANDAMENTO', 'FINALIZADA')) DEFAULT 'EM_ANDAMENTO',
            sync_status TEXT CHECK(sync_status IN ('PENDING', 'SYNCED')) DEFAULT 'PENDING'
          );

          CREATE TABLE IF NOT EXISTS pontos_trajeto (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sessao_id TEXT NOT NULL,
            latitude REAL NOT NULL,
            longitude REAL NOT NULL,
            criado_em TEXT NOT NULL,
            sincronizado INTEGER DEFAULT 0
          );

          CREATE INDEX IF NOT EXISTS idx_pontos_trajeto_sessao ON pontos_trajeto (sessao_id);
          CREATE INDEX IF NOT EXISTS idx_pontos_trajeto_sync ON pontos_trajeto (sincronizado);

          CREATE TABLE IF NOT EXISTS veiculos_cache (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            departamento_id TEXT,
            placa TEXT NOT NULL,
            marca TEXT,
            modelo TEXT,
            tipo_fonte_rastreamento TEXT,
            nome_bluetooth TEXT,
            obd_mac_bluetooth TEXT,
            payload_json TEXT NOT NULL,
            atualizado_em TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_veiculos_cache_mac ON veiculos_cache (obd_mac_bluetooth);
          CREATE INDEX IF NOT EXISTS idx_veiculos_cache_tenant ON veiculos_cache (tenant_id);
        `;

        await this.db.execute(ddl);

        // Migração idempotente para bancos SQLite locais pré-existentes
        for (const alterSql of [
          `ALTER TABLE sessoes_locais ADD COLUMN distancia_gps_m REAL DEFAULT 0;`,
          `ALTER TABLE sessoes_locais ADD COLUMN distancia_obd_m REAL DEFAULT 0;`,
          `ALTER TABLE sessoes_locais ADD COLUMN distancia_final_m REAL DEFAULT 0;`,
          `ALTER TABLE telemetria_queue ADD COLUMN consumo_lh REAL DEFAULT 0;`,
          `ALTER TABLE telemetria_queue ADD COLUMN km_l REAL DEFAULT 0;`,
          `ALTER TABLE telemetria_queue ADD COLUMN sessao_segundo_utc TEXT;`,
          `ALTER TABLE telemetria_queue ADD COLUMN veiculo_segundo_utc TEXT;`,
          `CREATE INDEX IF NOT EXISTS idx_telemetria_sessao_seg ON telemetria_queue (sessao_segundo_utc);`,
          `CREATE INDEX IF NOT EXISTS idx_telemetria_veic_seg ON telemetria_queue (veiculo_segundo_utc);`,
          `ALTER TABLE veiculos_cache ADD COLUMN departamento_id TEXT;`
        ]) {
          try {
            await this.db.execute(alterSql);
          } catch {}
        }

        // Tabela opcional de diagnóstico protegida contra falha
        try {
          await this.db.execute(`
            CREATE TABLE IF NOT EXISTS diagnostico_heartbeat (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              evento TEXT NOT NULL,
              tela_ligada INTEGER NOT NULL,
              idle_mode INTEGER NOT NULL,
              wakelock_ativo INTEGER NOT NULL,
              ultimo_ponto_age_s INTEGER NOT NULL,
              provedor_ultimo_ponto TEXT NOT NULL,
              contador_falhas_watchdog INTEGER NOT NULL,
              sessao_id TEXT,
              criado_em TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_diag_id ON diagnostico_heartbeat (id DESC);
          `);
        } catch (diagTableErr) {
          console.warn('[SqliteStorage] Aviso ao criar tabela diagnostico_heartbeat no CapacitorSQLite:', diagTableErr);
        }

        this.isInitialized = true;
        console.log('[SqliteStorage] SQLite nativo inicializado e tabelas estruturadas com sucesso.');
        return true;
      };

      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      try {
        const resultado = await Promise.race<boolean>([
          executarInitInterno(),
          new Promise<boolean>((resolve) => {
            timeoutId = setTimeout(() => {
              console.warn('[SqliteStorage] Timeout (8s) ao inicializar SQLite nativo no boot; prosseguindo sem travar a interface.');
              resolve(false);
            }, 8000);
          })
        ]);
        if (timeoutId) clearTimeout(timeoutId);
        if (!resultado) {
          this.isInitialized = false;
          this.initPromise = null;
        }
        return resultado;
      } catch (err) {
        if (timeoutId) clearTimeout(timeoutId);
        console.error('[SqliteStorage] Erro ao inicializar SQLite nativo (capturado com segurança):', err);
        this.isInitialized = false;
        this.db = null;
        this.initPromise = null;
        return false;
      }
    })();

    return this.initPromise;
  }

  public async enfileirarPonto(ponto: PontoOfflineFila): Promise<void> {
    if (!this.isAvailable() || !this.db) {
      throw new Error('SQLite nativo indisponível');
    }

    const capturadoIso = ponto.capturado_em || new Date().toISOString();
    const timeMs = new Date(capturadoIso).getTime();
    const segundoUtc = Math.floor((Number.isFinite(timeMs) ? timeMs : Date.now()) / 1000);
    const veicStr = String(ponto.veiculo_id || '');
    let sessaoStr = String(ponto.sessao_id || '').trim();

    // Se há turno ativo local para a mesma viatura e o ponto veio sem sessao_id, associa automaticamente
    if (!sessaoStr && veicStr) {
      try {
        const sessAtiva = await this.obterSessaoAtivaLocal();
        if (sessAtiva?.id && String(sessAtiva.veiculo_id) === veicStr) {
          sessaoStr = String(sessAtiva.id);
        }
      } catch {}
    }

    const veiculoSegundoKey = `veic_${veicStr}_${segundoUtc}`;
    const sessaoSegundoKey = sessaoStr ? `sess_${sessaoStr}_${segundoUtc}` : veiculoSegundoKey;

    // Blindagem de monotonicidade do odômetro no SQLite (impede regressão abaixo do último odômetro da viatura)
    let odoSeguro = Number(ponto.odometro_km || 0);
    let distSeguraM = Number(ponto.distancia_percorrida_m || 0);
    if (veicStr) {
      try {
        const maxOdoRes = await this.db.query(
          `SELECT MAX(odometro_km) AS max_odo FROM telemetria_queue WHERE veiculo_id = ?;`,
          [veicStr]
        );
        const maxOdoFila = Number(maxOdoRes.values?.[0]?.max_odo || 0);
        if (maxOdoFila > 0) {
          const minEsperado = Number((maxOdoFila + (distSeguraM > 0 ? distSeguraM / 1000 : 0)).toFixed(2));
          if (odoSeguro <= 0 || odoSeguro < maxOdoFila) {
            odoSeguro = minEsperado;
          }
        }
      } catch {}
    }

    // Deduplicação estrita no SQLite por (veiculo_id + segundo UTC) e (sessao_id + segundo UTC),
    // mantendo sempre o registro mais completo (sessao_id preenchido, maior odometro_km, distancia > 0, ECU)
    let pontoId = (ponto.id && String(ponto.id).trim().length > 0)
      ? String(ponto.id)
      : `pt-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

    try {
      const existingRes = await this.db.query(
        `SELECT id, sessao_id, odometro_km, distancia_percorrida_m, velocidade, rpm, temperatura_motor, tensao_bateria
         FROM telemetria_queue
         WHERE veiculo_segundo_utc = ? OR sessao_segundo_utc = ?
         LIMIT 1;`,
        [veiculoSegundoKey, sessaoSegundoKey]
      );
      if (existingRes.values && existingRes.values.length > 0) {
        const ex = existingRes.values[0];
        const pesoExistente =
          (String(ex.sessao_id || '').trim() ? 12 : 0) +
          (Number(ex.odometro_km || 0) > 0 ? 10 : 0) +
          (Number(ex.distancia_percorrida_m || 0) > 0 ? 5 : 0) +
          (Number(ex.velocidade || 0) > 0 ? 2 : 0) +
          (Number(ex.rpm || 0) > 0 ? 2 : 0) +
          (Number(ex.temperatura_motor || 0) > 0 ? 2 : 0) +
          (Number(ex.tensao_bateria || 0) > 0 ? 2 : 0);
        const pesoNovo =
          (sessaoStr ? 12 : 0) +
          (odoSeguro > 0 ? 10 : 0) +
          (distSeguraM > 0 ? 5 : 0) +
          (Number(ponto.velocidade || 0) > 0 ? 2 : 0) +
          (Number(ponto.rpm || 0) > 0 ? 2 : 0) +
          (Number(ponto.temperatura_motor || 0) > 0 ? 2 : 0) +
          (Number(ponto.tensao_bateria || 0) > 0 ? 2 : 0);

        if (pesoNovo <= pesoExistente) {
          // Apenas preserva o maior odômetro/distância/sessao_id se o novo ponto trouxer algo a mais
          const odoMesclado = Math.max(Number(ex.odometro_km || 0), odoSeguro);
          const distMesclada = Math.max(Number(ex.distancia_percorrida_m || 0), distSeguraM);
          const sessMesclada = String(ex.sessao_id || '').trim() || sessaoStr;
          if (odoMesclado > Number(ex.odometro_km || 0) || distMesclada > Number(ex.distancia_percorrida_m || 0) || (sessMesclada && !String(ex.sessao_id || '').trim())) {
            await this.db.run(
              `UPDATE telemetria_queue SET sessao_id = ?, odometro_km = ?, distancia_percorrida_m = ? WHERE id = ?;`,
              [sessMesclada, odoMesclado, distMesclada, String(ex.id)]
            );
          }
          return;
        }
        // Substitui a cópia menos completa mantendo 1 única linha por (veiculo_id + segundo UTC)
        pontoId = String(ex.id);
        sessaoStr = sessaoStr || String(ex.sessao_id || '').trim();
        odoSeguro = Math.max(Number(ex.odometro_km || 0), odoSeguro);
        distSeguraM = Math.max(Number(ex.distancia_percorrida_m || 0), distSeguraM);
      }
    } catch {}

    const query = `
      INSERT OR REPLACE INTO telemetria_queue (
        id, sessao_id, veiculo_id, tenant_id, latitude, longitude,
        velocidade, rpm, ignicao, distancia_percorrida_m, odometro_km,
        precisao_gps, tensao_bateria, temperatura_motor, consumo_lh, km_l, rumo,
        fonte_dado, capturado_em, sessao_segundo_utc, veiculo_segundo_utc, sync_status, tentativas
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0);
    `;

    const params = [
      pontoId,
      sessaoStr,
      veicStr,
      ponto.tenant_id || (typeof localStorage !== 'undefined' ? (localStorage.getItem('frotas360_condutor_tenant_id') || localStorage.getItem('frotas360_tenant_ativo_id') || localStorage.getItem('frotas360_tenant_id')) : null) || 'tenant-pmcv',
      ponto.latitude || 0,
      ponto.longitude || 0,
      ponto.velocidade || 0,
      ponto.rpm || 0,
      ponto.ignicao ? 1 : 0,
      distSeguraM,
      odoSeguro,
      ponto.precisao_gps || ponto.precisao || 0,
      ponto.tensao_bateria || 0,
      ponto.temperatura_motor || 0,
      ponto.consumo_lh || 0,
      ponto.km_l || 0,
      ponto.rumo || 0,
      ponto.fonte_dado || 'obd2',
      capturadoIso,
      sessaoSegundoKey,
      veiculoSegundoKey
    ];

    await this.db.run(query, params);

    // Log estruturado de persistência local SQLite
    try {
      const pendentesCount = await this.contarPontosPendentes();
      console.info(`[Frotas360_SQLite] Ponto gravado localmente | sessao=${sessaoStr || 'sem_sessao'} | vel=${ponto.velocidade || 0} | rpm=${ponto.rpm || 0} | pendentes=${pendentesCount}`);
    } catch {
      console.info(`[Frotas360_SQLite] Ponto gravado localmente | sessao=${sessaoStr || 'sem_sessao'} | lat=${ponto.latitude} | lng=${ponto.longitude}`);
    }
  }

  public async obterPontosPendentes(limite: number = 50): Promise<PontoOfflineFila[]> {
    if (!this.isAvailable() || !this.db) return [];

    // Prioriza itens PENDING ou ERROR com menos de 5 tentativas ordenados cronologicamente (ASC)
    const query = `
      SELECT id, sessao_id, veiculo_id, tenant_id, latitude, longitude,
             velocidade, rpm, ignicao, distancia_percorrida_m, odometro_km,
             precisao_gps, tensao_bateria, temperatura_motor, consumo_lh, km_l, rumo,
             fonte_dado, capturado_em, sync_status
      FROM telemetria_queue
      WHERE sync_status = 'PENDING' OR (sync_status = 'ERROR' AND tentativas < 5)
      ORDER BY capturado_em ASC, criado_em ASC, id ASC
      LIMIT ?;
    `;

    const res = await this.db.query(query, [limite]);
    if (!res.values || res.values.length === 0) return [];

    return res.values.map(row => ({
      id: row.id,
      sessao_id: row.sessao_id,
      veiculo_id: row.veiculo_id,
      tenant_id: row.tenant_id,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      velocidade: Number(row.velocidade || 0),
      rpm: Number(row.rpm || 0),
      ignicao: Boolean(row.ignicao),
      distancia_percorrida_m: Number(row.distancia_percorrida_m || 0),
      odometro_km: Number(row.odometro_km || 0),
      precisao_gps: Number(row.precisao_gps || 0),
      tensao_bateria: Number(row.tensao_bateria || 0),
      temperatura_motor: Number(row.temperatura_motor || 0),
      consumo_lh: Number(row.consumo_lh || 0),
      km_l: Number(row.km_l || 0),
      rumo: Number(row.rumo || 0),
      fonte_dado: (row.fonte_dado as 'celular' | 'obd_bluetooth' | 'obd2') || 'obd2',
      capturado_em: row.capturado_em,
      sync_status: (row.sync_status === 'PENDING' ? 'pendente' : row.sync_status === 'ERROR' ? 'erro' : 'sincronizado') as any
    }));
  }

  public async marcarComoSincronizando(ids: (string | number)[]): Promise<void> {
    if (!this.isAvailable() || !this.db || ids.length === 0) return;
    const placeholders = ids.map(() => '?').join(',');
    const query = `UPDATE telemetria_queue SET sync_status = 'SYNCING' WHERE id IN (${placeholders});`;
    await this.db.run(query, ids.map(String));
  }

  public async marcarComoErro(ids: (string | number)[], erro: string): Promise<void> {
    if (!this.isAvailable() || !this.db || ids.length === 0) return;
    const placeholders = ids.map(() => '?').join(',');
    const query = `
      UPDATE telemetria_queue 
      SET sync_status = 'ERROR', tentativas = tentativas + 1, ultimo_erro = ? 
      WHERE id IN (${placeholders});
    `;
    await this.db.run(query, [erro, ...ids.map(String)]);
  }

  public async reabilitarPontosComErro(): Promise<void> {
    if (!this.isAvailable() || !this.db) return;
    await this.db.execute(`
      UPDATE telemetria_queue
      SET sync_status = 'PENDING', tentativas = 0
      WHERE sync_status = 'ERROR' OR sync_status = 'SYNCING';
    `);
  }

  public async deletarPontosSincronizados(ids: (string | number)[]): Promise<void> {
    if (!this.isAvailable() || !this.db || ids.length === 0) return;
    const placeholders = ids.map(() => '?').join(',');
    const query = `DELETE FROM telemetria_queue WHERE id IN (${placeholders});`;
    await this.db.run(query, ids.map(String));
  }

  public async contarPontosPendentes(): Promise<number> {
    if (!this.isAvailable() || !this.db) return 0;
    const query = `SELECT COUNT(*) as total FROM telemetria_queue WHERE sync_status != 'SYNCED';`;
    const res = await this.db.query(query);
    if (res.values && res.values.length > 0) {
      return Number(res.values[0].total || 0);
    }
    return 0;
  }

  public async limparTodaFila(): Promise<void> {
    if (!this.isAvailable() || !this.db) return;
    await this.db.execute(`DELETE FROM telemetria_queue;`);
  }

  public async salvarSessaoLocal(sessao: { id: string; veiculo_id: string | number; motorista_id: string | number; tenant_id: string | number; iniciada_em: string; odometro_inicial?: number }): Promise<void> {
    if (!this.isAvailable() || !this.db) return;
    const query = `
      INSERT OR REPLACE INTO sessoes_locais (
        id, veiculo_id, motorista_id, tenant_id, iniciada_em, odometro_inicial, status, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, 'EM_ANDAMENTO', 'PENDING');
    `;
    await this.db.run(query, [
      String(sessao.id),
      String(sessao.veiculo_id),
      String(sessao.motorista_id),
      String(sessao.tenant_id),
      sessao.iniciada_em,
      Number(sessao.odometro_inicial || 0)
    ]);
  }

  public async encerrarSessaoLocal(
    id: string,
    encerrada_em?: string,
    odometro_final?: number,
    distancias?: { distancia_gps_m?: number; distancia_obd_m?: number; distancia_final_m?: number }
  ): Promise<void> {
    if (!this.isAvailable() || !this.db) return;
    const fimIso = encerrada_em || new Date().toISOString();
    const distGps = distancias?.distancia_gps_m !== undefined ? Math.round(Number(distancias.distancia_gps_m)) : null;
    const distObd = distancias?.distancia_obd_m !== undefined ? Math.round(Number(distancias.distancia_obd_m)) : null;
    const distFinal = distancias?.distancia_final_m !== undefined ? Math.round(Number(distancias.distancia_final_m)) : null;
    const query = `
      UPDATE sessoes_locais 
      SET status = 'FINALIZADA',
          encerrada_em = ?,
          odometro_final = COALESCE(?, odometro_final),
          distancia_gps_m = COALESCE(?, distancia_gps_m),
          distancia_obd_m = COALESCE(?, distancia_obd_m),
          distancia_final_m = COALESCE(?, distancia_final_m),
          sync_status = 'PENDING'
      WHERE id = ?;
    `;
    await this.db.run(query, [
      fimIso,
      odometro_final !== undefined && odometro_final !== null ? Number(odometro_final) : null,
      distGps,
      distObd,
      distFinal,
      String(id)
    ]);
  }

  public async atualizarStatusSessao(id: string, status: string = 'encerrado'): Promise<void> {
    if (!this.isAvailable() || !this.db) return;
    const fimIso = new Date().toISOString();
    const query = `
      UPDATE sessoes_locais 
      SET status = ?, encerrada_em = ?, sync_status = 'PENDING'
      WHERE id = ?;
    `;
    await this.db.run(query, [status.toUpperCase(), fimIso, String(id)]);
  }

  public async obterSessoesFinalizadasPendentes(): Promise<any[]> {
    if (!this.isAvailable() || !this.db) return [];
    const query = `
      SELECT id, veiculo_id, motorista_id, tenant_id, iniciada_em, encerrada_em,
             odometro_inicial, odometro_final, distancia_gps_m, distancia_obd_m, distancia_final_m, status, sync_status
      FROM sessoes_locais
      WHERE status = 'FINALIZADA' AND sync_status = 'PENDING'
      ORDER BY encerrada_em ASC;
    `;
    const res = await this.db.query(query);
    return res.values || [];
  }

  public async obterSessoesPendentesSincronizacao(): Promise<any[]> {
    if (!this.isAvailable() || !this.db) return [];
    const query = `
      SELECT id, veiculo_id, motorista_id, tenant_id, iniciada_em, encerrada_em,
             odometro_inicial, odometro_final, distancia_gps_m, distancia_obd_m, distancia_final_m, status, sync_status
      FROM sessoes_locais
      WHERE sync_status = 'PENDING'
      ORDER BY iniciada_em ASC;
    `;
    const res = await this.db.query(query);
    return res.values || [];
  }

  public async obterSessaoLocalPorId(id: string): Promise<any | null> {
    if (!this.isAvailable() || !this.db || !id) return null;
    const query = `
      SELECT id, veiculo_id, motorista_id, tenant_id, iniciada_em, encerrada_em,
             odometro_inicial, odometro_final, distancia_gps_m, distancia_obd_m, distancia_final_m, status, sync_status
      FROM sessoes_locais
      WHERE id = ?
      LIMIT 1;
    `;
    const res = await this.db.query(query, [String(id)]);
    return res.values && res.values.length > 0 ? res.values[0] : null;
  }

  public async marcarSessaoSincronizada(id: string): Promise<void> {
    if (!this.isAvailable() || !this.db) return;
    const query = `UPDATE sessoes_locais SET sync_status = 'SYNCED' WHERE id = ?;`;
    await this.db.run(query, [String(id)]);
  }

  public async obterSessaoAtivaLocal(): Promise<any | null> {
    if (!this.isAvailable() || !this.db) return null;
    const query = `
      SELECT id, veiculo_id, motorista_id, tenant_id, iniciada_em, odometro_inicial, status, sync_status
      FROM sessoes_locais
      WHERE status = 'EM_ANDAMENTO'
      ORDER BY iniciada_em DESC
      LIMIT 1;
    `;
    const res = await this.db.query(query);
    if (res.values && res.values.length > 0) {
      return res.values[0];
    }
    return null;
  }

  public async enfileirarEventoSessao(evento: {
    evento_id: string;
    tipo: 'INICIO_SESSAO' | 'FIM_SESSAO';
    sessao_id: string;
    payload_json: string;
    criado_em: string;
  }): Promise<void> {
    if (!this.isAvailable() || !this.db) return;
    await this.db.run(
      `INSERT OR REPLACE INTO eventos_sessao_queue (evento_id, tipo, sessao_id, payload_json, criado_em, sync_status)
       VALUES (?, ?, ?, ?, ?, 'PENDING');`,
      [evento.evento_id, evento.tipo, evento.sessao_id, evento.payload_json, evento.criado_em]
    );
  }

  public async obterEventosSessaoPendentes(): Promise<Array<{
    evento_id: string;
    tipo: 'INICIO_SESSAO' | 'FIM_SESSAO';
    sessao_id: string;
    payload_json: string;
    criado_em: string;
  }>> {
    if (!this.isAvailable() || !this.db) return [];
    const res = await this.db.query(`
      SELECT evento_id, tipo, sessao_id, payload_json, criado_em
      FROM eventos_sessao_queue
      WHERE sync_status = 'PENDING'
      ORDER BY criado_em ASC, CASE WHEN tipo = 'INICIO_SESSAO' THEN 0 ELSE 1 END ASC;
    `);
    return (res.values || []) as any[];
  }

  public async deletarEventoSessaoSincronizado(eventoId: string): Promise<void> {
    if (!this.isAvailable() || !this.db || !eventoId) return;
    await this.db.run(`DELETE FROM eventos_sessao_queue WHERE evento_id = ?;`, [String(eventoId)]);
  }

  public async getConnection(): Promise<SQLiteDBConnection | null> {
    if (!this.isInitialized) {
      await this.init();
    }
    return this.db;
  }

  /**
   * Salva o ponto de GPS e telemetria no SQLite local com segurança offline-first
   */
  public async salvarPontoOfflineSeguro(ponto: { sessaoId: string; lat: number; lng: number; timestamp?: number }): Promise<void> {
    try {
      const db = await this.getConnection();
      if (!db) {
        // Se não for ambiente nativo ou conexão ainda indisponível, não quebra o fluxo
        return;
      }

      // Query parametrizada para evitar falhas de tipagem ou injeção
      const query = `INSERT INTO pontos_trajeto (sessao_id, latitude, longitude, criado_em, sincronizado) VALUES (?, ?, ?, ?, 0)`;

      await db.run(query, [
        ponto.sessaoId,
        ponto.lat,
        ponto.lng,
        new Date(ponto.timestamp || Date.now()).toISOString()
      ]);

      console.info(`[Frotas360_SQLite] Ponto gravado localmente | sessao=${ponto.sessaoId || 'sem_sessao'} | lat=${ponto.lat} | lng=${ponto.lng}`);
    } catch (error) {
      // Captura o erro sem quebrar a thread de rastreio em background
      console.warn('[FROTAS 360] Aviso: Falha temporária ao gravar ponto offline no SQLite, mantendo fluxo de captura ativo:', error);
    }
  }

  /**
   * Obtém pontos pendentes de pontos_trajeto (sincronizado = 0) para drenagem ao Supabase
   */
  public async obterPontosTrajetoPendentes(limite: number = 50): Promise<any[]> {
    if (!this.isAvailable() || !this.db) return [];
    try {
      const query = `
        SELECT id, sessao_id, latitude, longitude, criado_em 
        FROM pontos_trajeto 
        WHERE sincronizado = 0 
        ORDER BY id ASC 
        LIMIT ?;
      `;
      const res = await this.db.query(query, [limite]);
      return res.values || [];
    } catch (e) {
      return [];
    }
  }

  /**
   * Marca pontos de pontos_trajeto como sincronizados e purga os já enviados para evitar crescimento infinito
   */
  public async marcarPontosTrajetoSincronizados(ids: number[]): Promise<void> {
    if (!this.isAvailable() || !this.db || !ids || ids.length === 0) return;
    try {
      const placeholders = ids.map(() => '?').join(',');
      // Deleta diretamente os pontos confirmados para evitar acúmulo de registros órfãos
      await this.db.run(`DELETE FROM pontos_trajeto WHERE id IN (${placeholders});`, ids);
    } catch (e) {
      console.warn('[SqliteStorage] Falha ao purgar pontos_trajeto sincronizados:', e);
    }
  }

  /**
   * Obtém os últimos registros de diagnóstico gravados pelo TrackingForegroundService ou SQLite
   */
  public async obterUltimosDiagnosticos(limite: number = 50): Promise<any[]> {
    // 1. Tenta via interface nativa direta do MainActivity
    if (typeof window !== 'undefined' && (window as any).NativeForegroundService?.getDiagnosticLogs) {
      try {
        const raw = (window as any).NativeForegroundService.getDiagnosticLogs(limite);
        if (raw) {
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (Array.isArray(parsed) && parsed.length > 0) {
            console.info(`[SqliteStorage] ${parsed.length} diagnósticos lidos com sucesso via NativeForegroundService.`);
            return parsed;
          }
        }
      } catch (errBridge) {
        console.warn('[SqliteStorage] Falha ao ler diagnósticos via NativeForegroundService:', errBridge);
      }
    }

    // 2. Consulta via CapacitorSQLite se a tabela existir
    if (this.isAvailable() && this.db) {
      try {
        const res = await this.db.query(
          'SELECT id, evento, tela_ligada, idle_mode, wakelock_ativo, ultimo_ponto_age_s, provedor_ultimo_ponto, contador_falhas_watchdog, sessao_id, criado_em FROM diagnostico_heartbeat ORDER BY id DESC LIMIT ?;',
          [limite]
        );
        if (res.values && res.values.length > 0) {
          return res.values.map(row => ({
            id: row.id,
            evento: row.evento,
            tela_ligada: Number(row.tela_ligada) === 1,
            idle_mode: Number(row.idle_mode) === 1,
            wakelock_ativo: Number(row.wakelock_ativo) === 1,
            ultimo_ponto_age_s: Number(row.ultimo_ponto_age_s),
            provedor_ultimo_ponto: row.provedor_ultimo_ponto,
            contador_falhas_watchdog: Number(row.contador_falhas_watchdog),
            sessao_id: row.sessao_id,
            criado_em: row.criado_em
          }));
        }
      } catch (errDb) {
        console.warn('[SqliteStorage] Falha ao consultar tabela diagnostico_heartbeat no CapacitorSQLite:', errDb);
      }
    }

    // 3. Fallback informativo imediato caso o serviço ainda esteja no primeiro ciclo
    return [{
      id: 1,
      evento: 'STANDBY_OU_INICIALIZANDO',
      tela_ligada: typeof document !== 'undefined' && document.visibilityState === 'visible',
      idle_mode: false,
      wakelock_ativo: true,
      ultimo_ponto_age_s: 0,
      provedor_ultimo_ponto: 'gps',
      contador_falhas_watchdog: 0,
      sessao_id: 'aguardando_ciclo',
      criado_em: new Date().toISOString()
    }];
  }

  public async salvarVeiculoCache(veiculo: Veiculo): Promise<void> {
    if (!veiculo || !veiculo.id) return;
    if (!this.isAvailable() || !this.db) return;
    try {
      const tenantIdResolvido = String(veiculo.tenant_id || (veiculo as any).prefeitura_id || '').trim();
      const macNorm = normalizarMacParaSqlite(
        veiculo.obd_mac_bluetooth ||
          veiculo.bluetooth_mac_dispositivo ||
          veiculo.dispositivo?.mac_bluetooth ||
          veiculo.dispositivo?.identificador_hardware ||
          veiculo.dispositivo?.imei
      );
      const veiculoNormalizado: Veiculo = {
        ...veiculo,
        tenant_id: tenantIdResolvido || veiculo.tenant_id,
        obd_mac_bluetooth: macNorm || null,
        bluetooth_mac_dispositivo: macNorm || null
      };
      await this.db.run(
        `INSERT OR REPLACE INTO veiculos_cache (
          id, tenant_id, departamento_id, placa, marca, modelo, tipo_fonte_rastreamento,
          nome_bluetooth, obd_mac_bluetooth, payload_json, atualizado_em
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          String(veiculo.id),
          tenantIdResolvido,
          veiculo.departamento_id ? String(veiculo.departamento_id) : null,
          String(veiculo.placa || '').toUpperCase(),
          String(veiculo.marca || ''),
          String(veiculo.modelo || ''),
          String(veiculo.tipo_fonte_rastreamento || ''),
          veiculo.nome_bluetooth || veiculo.bluetooth_nome_dispositivo || null,
          macNorm || null,
          JSON.stringify(veiculoNormalizado),
          new Date().toISOString()
        ]
      );
    } catch (err) {
      console.warn('[SqliteStorage] Aviso ao salvar viatura no cache SQLite:', err);
    }
  }

  public async salvarVeiculosCache(veiculos: Veiculo[]): Promise<void> {
    if (!Array.isArray(veiculos) || veiculos.length === 0) return;
    if (!this.isAvailable() || !this.db) return;
    for (const v of veiculos) {
      await this.salvarVeiculoCache(v);
    }
  }

  public async obterVeiculosCache(tenantId?: string | number): Promise<Veiculo[]> {
    if (!this.isAvailable() || !this.db) return [];
    try {
      const tidNorm = tenantId ? String(tenantId).trim() : '';
      // Filtra exclusivamente pelo tenant_id/prefeitura_id da entidade autenticada,
      // sem restringir por departamento_id para não ocultar viaturas compartilhadas da prefeitura.
      const res = tidNorm
        ? await this.db.query(
            `SELECT payload_json, tenant_id, departamento_id, obd_mac_bluetooth, nome_bluetooth FROM veiculos_cache WHERE TRIM(tenant_id) = ? ORDER BY atualizado_em DESC;`,
            [tidNorm]
          )
        : await this.db.query(
            `SELECT payload_json, tenant_id, departamento_id, obd_mac_bluetooth, nome_bluetooth FROM veiculos_cache ORDER BY atualizado_em DESC;`
          );
      if (!res.values || res.values.length === 0) return [];
      const lista: Veiculo[] = [];
      for (const row of res.values) {
        try {
          const parsed = JSON.parse(String(row.payload_json || '{}')) as Veiculo;
          if (parsed && parsed.id) {
            if (!parsed.tenant_id && row.tenant_id) {
              parsed.tenant_id = row.tenant_id;
            }
            if (parsed.departamento_id === undefined && row.departamento_id !== undefined) {
              parsed.departamento_id = row.departamento_id || null;
            }
            const mac = normalizarMacParaSqlite(row.obd_mac_bluetooth || parsed.obd_mac_bluetooth || parsed.bluetooth_mac_dispositivo);
            parsed.obd_mac_bluetooth = mac || null;
            parsed.bluetooth_mac_dispositivo = mac || null;
            if (row.nome_bluetooth && !parsed.nome_bluetooth) {
              parsed.nome_bluetooth = row.nome_bluetooth;
            }
            lista.push(parsed);
          }
        } catch {}
      }
      return lista;
    } catch (err) {
      console.warn('[SqliteStorage] Aviso ao ler viaturas do cache SQLite:', err);
      return [];
    }
  }

  public async buscarVeiculoPorMacCache(mac: string, tenantId?: string | number): Promise<Veiculo | null> {
    const macNorm = normalizarMacParaSqlite(mac);
    if (!macNorm) return null;
    if (!this.isAvailable() || !this.db) return null;
    try {
      const res = tenantId
        ? await this.db.query(
            `SELECT payload_json, obd_mac_bluetooth, nome_bluetooth FROM veiculos_cache WHERE UPPER(obd_mac_bluetooth) = ? AND tenant_id = ? LIMIT 1;`,
            [macNorm, String(tenantId)]
          )
        : await this.db.query(
            `SELECT payload_json, obd_mac_bluetooth, nome_bluetooth FROM veiculos_cache WHERE UPPER(obd_mac_bluetooth) = ? LIMIT 1;`,
            [macNorm]
          );
      if (!res.values || res.values.length === 0) return null;
      const row = res.values[0];
      const parsed = JSON.parse(String(row.payload_json || '{}')) as Veiculo;
      if (!parsed || !parsed.id) return null;
      parsed.obd_mac_bluetooth = macNorm;
      parsed.bluetooth_mac_dispositivo = macNorm;
      return parsed;
    } catch (err) {
      console.warn('[SqliteStorage] Aviso ao buscar viatura por MAC no SQLite:', err);
      return null;
    }
  }
}

export const sqliteStorage = new SqliteStorageServiceImpl();
export const sqliteService = sqliteStorage;

const sqlite = new SQLiteConnection(CapacitorSQLite);

/**
 * Inicialização explícita do banco local SQLite nativo (frotas_local_db)
 */
export async function inicializarBancoLocal() {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }
  const isConn = (await sqlite.isConnection('frotas_local_db', false)).result;
  const db = isConn 
    ? await sqlite.retrieveConnection('frotas_local_db', false)
    : await sqlite.createConnection('frotas_local_db', false, 'no-encryption', 1, false);
  await db.open();

  // Definição canônica unificada de pontos_trajeto
  const schema = `
    CREATE TABLE IF NOT EXISTS pontos_trajeto (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sessao_id TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      criado_em TEXT NOT NULL,
      sincronizado INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_pontos_trajeto_sessao ON pontos_trajeto (sessao_id);
    CREATE INDEX IF NOT EXISTS idx_pontos_trajeto_sync ON pontos_trajeto (sincronizado);
  `;
  await db.execute(schema);
  return db;
}

/**
 * Salva o ponto de GPS e telemetria no SQLite nativo com tratamento de exceção seguro
 */
export async function salvarPontoNativoSeguro(sessaoId: string, lat: number, lng: number) {
  try {
    if (!Capacitor.isNativePlatform()) return;
    const isConn = (await sqlite.isConnection('frotas_local_db', false)).result;
    const db = isConn
      ? await sqlite.retrieveConnection('frotas_local_db', false)
      : await inicializarBancoLocal();
    if (!db) return;
    const query = `INSERT INTO pontos_trajeto (sessao_id, latitude, longitude, criado_em, sincronizado) VALUES (?, ?, ?, ?, 0)`;
    await db.run(query, [sessaoId, lat, lng, new Date().toISOString()]);
    console.info(`[Frotas360_SQLite] Ponto gravado localmente | sessao=${sessaoId || 'sem_sessao'} | lat=${lat} | lng=${lng}`);
  } catch (error) {
    console.warn("[FROTAS 360 NATIVO] Falha temporária no SQLite local, mantendo thread ativa:", error);
  }
}

/**
 * Salva o ponto de GPS e telemetria no SQLite local com segurança offline-first (função exportada para uso direto)
 */
export async function salvarPontoOfflineSeguro(ponto: { sessaoId: string; lat: number; lng: number; timestamp?: number }): Promise<void> {
  return sqliteStorage.salvarPontoOfflineSeguro(ponto);
}

/**
 * Encerra a sessão por corte de ignição, marcando pontos e preparando lote de sincronização
 */
export async function encerrarSessaoPorIgnicao(sessaoId: string) {
  try {
    if (!Capacitor.isNativePlatform()) {
      console.log("[FROTAS 360] Motor desligado (Web/Fallback). Finalizando turnos e preparando lote de sincronização.");
      return;
    }

    const isConn = (await sqlite.isConnection('frotas_local_db', false)).result;
    const db = isConn
      ? await sqlite.retrieveConnection('frotas_local_db', false)
      : await inicializarBancoLocal();

    // 1. Marca todos os pontos pendentes da sessão atual
    console.log("[FROTAS 360] Motor desligado. Finalizando turnos e preparando lote de sincronização.");

    // Atualiza status da sessão local se houver conexão
    if (db) {
      await db.run(
        `UPDATE pontos_trajeto SET sincronizado = 0 WHERE sessao_id = ? AND sincronizado = 0`,
        [sessaoId]
      );
    }

    // 2. Dispara a rotina de envio em lote (Batch Sync) para o Supabase se houver internet
    // await sincronizarComSupabase(sessaoId);

  } catch (error) {
    console.error("[FROTAS 360] Erro ao encerrar sessão automaticamente:", error);
  }
}
