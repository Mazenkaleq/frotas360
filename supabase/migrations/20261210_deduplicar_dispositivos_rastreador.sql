-- ============================================================================
-- Frotas 360 — Migration idempotente de deduplicação de dispositivos_rastreador
-- Remove duplicatas mantendo o registro mais recente/ativo por:
--   1) (tenant_id, UPPER(BTRIM(identificador_hardware)))
--   2) (tenant_id, veiculo_id, UPPER(BTRIM(tipo_hardware))) para dispositivos OBD2
-- Atualiza referências em veiculos.dispositivo_id antes da remoção e cria
-- índices únicos parciais para impedir duplicações futuras no banco.
-- ============================================================================

BEGIN;

-- 1. Normaliza identificador_hardware (trim + uppercase; string vazia -> NULL)
UPDATE public.dispositivos_rastreador
SET identificador_hardware = NULLIF(UPPER(BTRIM(identificador_hardware)), '')
WHERE identificador_hardware IS NOT NULL;

-- 2. Remove duplicatas por (tenant_id, UPPER(BTRIM(identificador_hardware)))
--    mantendo o registro mais recente/ativo e realinhando veiculos.dispositivo_id
WITH ranked_hw AS (
  SELECT
    id,
    tenant_id,
    UPPER(BTRIM(identificador_hardware)) AS hw_key,
    FIRST_VALUE(id) OVER (
      PARTITION BY tenant_id, UPPER(BTRIM(identificador_hardware))
      ORDER BY
        CASE WHEN veiculo_id IS NOT NULL THEN 0 ELSE 1 END,
        CASE WHEN LOWER(COALESCE(status_conexao, '')) IN ('online', 'conectado') THEN 0 ELSE 1 END,
        COALESCE(ultima_comunicacao, criado_em) DESC NULLS LAST,
        criado_em DESC NULLS LAST,
        id ASC
    ) AS keep_id,
    ROW_NUMBER() OVER (
      PARTITION BY tenant_id, UPPER(BTRIM(identificador_hardware))
      ORDER BY
        CASE WHEN veiculo_id IS NOT NULL THEN 0 ELSE 1 END,
        CASE WHEN LOWER(COALESCE(status_conexao, '')) IN ('online', 'conectado') THEN 0 ELSE 1 END,
        COALESCE(ultima_comunicacao, criado_em) DESC NULLS LAST,
        criado_em DESC NULLS LAST,
        id ASC
    ) AS rn
  FROM public.dispositivos_rastreador
  WHERE identificador_hardware IS NOT NULL
    AND BTRIM(identificador_hardware) <> ''
),
relink_hw AS (
  UPDATE public.veiculos v
  SET dispositivo_id = r.keep_id
  FROM ranked_hw r
  WHERE r.rn > 1
    AND v.dispositivo_id = r.id
)
DELETE FROM public.dispositivos_rastreador d
USING ranked_hw r
WHERE d.id = r.id
  AND r.rn > 1;

-- 3. Remove duplicatas OBD2 vinculadas à mesma viatura no mesmo tenant
--    (ex.: registro legado sem identificador_hardware ou PWA duplicando o OBD2 ativo)
WITH ranked_veic AS (
  SELECT
    id,
    FIRST_VALUE(id) OVER (
      PARTITION BY tenant_id, veiculo_id, UPPER(BTRIM(COALESCE(tipo_hardware, 'OBD2_BLUETOOTH')))
      ORDER BY
        CASE WHEN identificador_hardware ~* '^([0-9A-F]{2}:){5}[0-9A-F]{2}$' THEN 0 ELSE 1 END,
        CASE WHEN identificador_hardware IS NOT NULL AND BTRIM(identificador_hardware) <> '' THEN 0 ELSE 1 END,
        CASE WHEN LOWER(COALESCE(status_conexao, '')) IN ('online', 'conectado') THEN 0 ELSE 1 END,
        COALESCE(ultima_comunicacao, criado_em) DESC NULLS LAST,
        criado_em DESC NULLS LAST,
        id ASC
    ) AS keep_id,
    ROW_NUMBER() OVER (
      PARTITION BY tenant_id, veiculo_id, UPPER(BTRIM(COALESCE(tipo_hardware, 'OBD2_BLUETOOTH')))
      ORDER BY
        CASE WHEN identificador_hardware ~* '^([0-9A-F]{2}:){5}[0-9A-F]{2}$' THEN 0 ELSE 1 END,
        CASE WHEN identificador_hardware IS NOT NULL AND BTRIM(identificador_hardware) <> '' THEN 0 ELSE 1 END,
        CASE WHEN LOWER(COALESCE(status_conexao, '')) IN ('online', 'conectado') THEN 0 ELSE 1 END,
        COALESCE(ultima_comunicacao, criado_em) DESC NULLS LAST,
        criado_em DESC NULLS LAST,
        id ASC
    ) AS rn
  FROM public.dispositivos_rastreador
  WHERE veiculo_id IS NOT NULL
    AND UPPER(BTRIM(COALESCE(tipo_hardware, ''))) IN ('OBD2_BLUETOOTH', 'OBD2_4G')
),
relink_veic AS (
  UPDATE public.veiculos v
  SET dispositivo_id = r.keep_id
  FROM ranked_veic r
  WHERE r.rn > 1
    AND v.dispositivo_id = r.id
)
DELETE FROM public.dispositivos_rastreador d
USING ranked_veic r
WHERE d.id = r.id
  AND r.rn > 1;

-- 4. Remove registro órfão legado "celular" sem veículo nem identificador de hardware
DELETE FROM public.dispositivos_rastreador
WHERE LOWER(id) = 'celular'
  AND veiculo_id IS NULL
  AND (identificador_hardware IS NULL OR BTRIM(identificador_hardware) = '');

-- 5. Índice único parcial por (tenant_id, UPPER(BTRIM(identificador_hardware)))
CREATE UNIQUE INDEX IF NOT EXISTS idx_dispositivos_rastreador_tenant_hw_uniq
  ON public.dispositivos_rastreador (tenant_id, UPPER(BTRIM(identificador_hardware)))
  WHERE identificador_hardware IS NOT NULL AND BTRIM(identificador_hardware) <> '';

-- 6. Índice único parcial por (tenant_id, veiculo_id, tipo_hardware) para dispositivos OBD2
CREATE UNIQUE INDEX IF NOT EXISTS idx_dispositivos_rastreador_tenant_veic_obd_uniq
  ON public.dispositivos_rastreador (tenant_id, veiculo_id, UPPER(BTRIM(tipo_hardware)))
  WHERE veiculo_id IS NOT NULL
    AND UPPER(BTRIM(COALESCE(tipo_hardware, ''))) IN ('OBD2_BLUETOOTH', 'OBD2_4G');

COMMIT;
