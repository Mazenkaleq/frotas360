-- Migration idempotente: Blindagem de duplicatas e ordenação cronológica em public.historico_posicoes
-- Projeto: Frotas 360 (build-329)
-- Seguro para reexecução no Supabase SQL Editor sem perda de dados válidos.

BEGIN;

-- 1. Garante preenchimento de capturado_em para registros legados que só possuem criado_em
UPDATE public.historico_posicoes
SET capturado_em = criado_em
WHERE capturado_em IS NULL
  AND criado_em IS NOT NULL;

-- 2. Remove duplicatas históricas por (veiculo_id + segundo UTC de capturado_em),
--    preservando SEMPRE a linha mais rica (sessao_id preenchido, maior odometro_km,
--    maior distancia_percorrida_m, presença de telemetria ECU e registro mais recente).
WITH ranqueadas AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY veiculo_id, date_trunc('second', capturado_em AT TIME ZONE 'UTC')
      ORDER BY
        (sessao_id IS NOT NULL) DESC,
        COALESCE(odometro_km, 0) DESC,
        COALESCE(distancia_percorrida_m, 0) DESC,
        (
          CASE
            WHEN COALESCE(rpm, 0) > 0
              OR COALESCE(temperatura_motor, 0) > 0
              OR COALESCE(tensao_bateria, 0) > 0
            THEN 1
            ELSE 0
          END
        ) DESC,
        criado_em DESC NULLS LAST,
        id DESC
    ) AS rn
  FROM public.historico_posicoes
  WHERE veiculo_id IS NOT NULL
    AND capturado_em IS NOT NULL
)
DELETE FROM public.historico_posicoes hp
USING ranqueadas r
WHERE hp.id = r.id
  AND r.rn > 1;

-- 3. Índice único parcial por (veiculo_id + segundo UTC) para impedir duplicatas futuras no banco
--    independentemente de sessao_id estar preenchido ou nulo.
CREATE UNIQUE INDEX IF NOT EXISTS idx_historico_posicoes_veiculo_segundo_uniq
  ON public.historico_posicoes (veiculo_id, date_trunc('second', capturado_em AT TIME ZONE 'UTC'))
  WHERE veiculo_id IS NOT NULL AND capturado_em IS NOT NULL;

-- 4. Índice cronológico composto para acelerar consultas ordenadas por capturado_em / criado_em
CREATE INDEX IF NOT EXISTS idx_historico_posicoes_veiculo_capturado_asc
  ON public.historico_posicoes (veiculo_id, capturado_em ASC, criado_em ASC);

COMMIT;
