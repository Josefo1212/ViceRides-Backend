-- 004_pago_idempotency_retry.sql — reintentos tras RECHAZADO (spec 015)
--
-- Corrección aprobada el 2026-11-22 (Art. 9.5): la `003` creó el índice con
-- `WHERE idempotency_key IS NOT NULL`, pero Q3/AC-013 exigen que un reintento
-- con la MISMA clave inserte una fila nueva cuando la anterior fue RECHAZADA.
-- No se edita la migración ya aplicada: esta es forward-only y reentrante;
-- el runner (scripts/db-migrate.mjs) la envuelve en una transacción.
-- Solo se recrea un índice: sin DDL de tablas, sin borrado de filas.

DROP INDEX IF EXISTS uq_pago_idempotency;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pago_idempotency
  ON public.pago_viaje (idempotency_key)
  WHERE idempotency_key IS NOT NULL
    AND estado_pago <> 'RECHAZADO';
