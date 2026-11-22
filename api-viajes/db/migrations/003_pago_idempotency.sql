-- 003_pago_idempotency.sql — idempotencia de pagos (spec 015)
--
-- DDL aditivo y solo hacia adelante (Art. 2.1, 9.5 aprobado el 2026-11-22).
-- No toca db/init.sql ni db/schema.dbml: pago_viaje es propiedad de
-- api-viajes (Art. 1.1). Idempotente (IF NOT EXISTS); el runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- - idempotency_key → la cabecera Idempotency-Key de CREATE_PAYMENT (Art. 4.2).
--   Se deja nullable para no reescribir pagos históricos; todo pago nuevo la
--   lleva siempre. El índice parcial permite varios NULL.
-- - referencia conserva su significado de negocio/PSP; ya no transporta la
--   idempotencia (Q2/Q5 de la spec 015).

ALTER TABLE public.pago_viaje
  ADD COLUMN IF NOT EXISTS idempotency_key varchar(64);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pago_idempotency
  ON public.pago_viaje (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
