-- Agrega coordenadas/dirección a viaje y zona para soporte de ubicaciones reales.
-- Idempotente.

BEGIN;

ALTER TABLE zona
  ADD COLUMN IF NOT EXISTS lat numeric(9,6),
  ADD COLUMN IF NOT EXISTS lng numeric(9,6);

ALTER TABLE viaje
  ADD COLUMN IF NOT EXISTS origen_lat numeric(9,6),
  ADD COLUMN IF NOT EXISTS origen_lng numeric(9,6),
  ADD COLUMN IF NOT EXISTS origen_direccion varchar(255),
  ADD COLUMN IF NOT EXISTS destino_lat numeric(9,6),
  ADD COLUMN IF NOT EXISTS destino_lng numeric(9,6),
  ADD COLUMN IF NOT EXISTS destino_direccion varchar(255);

COMMIT;
