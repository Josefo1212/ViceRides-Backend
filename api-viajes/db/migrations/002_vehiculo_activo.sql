-- 002_vehiculo_activo.sql — baja lógica de `vehiculo` (spec 012)
--
-- DDL aditivo y solo hacia adelante (Art. 2.1, 9.5 aprobado). No toca
-- db/init.sql como fuente de verdad: `vehiculo` es propiedad de api-viajes
-- (Art. 1.1). Idempotente (ADD COLUMN IF NOT EXISTS); el runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- - `activo` → baja lógica, sin borrado físico (Art. 2.4); `vehiculo` ya tiene
--   `created_at`/`updated_at` (marca de agua del DW, Art. 8.1).
--
-- Aprobación Art. 9.5 (2026-11-19): ALTER TABLE vehiculo otorgado al aprobar la
-- spec de 012 (junto con el cambio aditivo del proto y el catálogo RBAC).

ALTER TABLE vehiculo
  ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
