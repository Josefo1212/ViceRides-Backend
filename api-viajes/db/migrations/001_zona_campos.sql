-- 001_zona_campos.sql — baja lógica y marcas de tiempo de `zona` (spec 011)
--
-- DDL aditivo y solo hacia adelante (Art. 2.1, 9.5 aprobado). No toca
-- db/init.sql ni db/schema.dbml como fuente de verdad: `zona` es propiedad de
-- api-viajes (Art. 1.1). Idempotente (ADD COLUMN IF NOT EXISTS); el runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- - `activo`    → baja lógica, sin borrado físico (Art. 2.4).
-- - `created_at`/`updated_at` → `updated_at` es la marca de agua para la
--   extracción incremental del DW (Art. 8.1).
--
-- Aprobación Art. 9.5 (2026-11-19): ALTER TABLE zona otorgado al aprobar la spec.

ALTER TABLE zona
  ADD COLUMN IF NOT EXISTS activo     boolean     NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
