-- 009_trip_actions.sql — siembra las actions de viaje (spec 013, api-viajes)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–008. Idempotente y hacia adelante: todo
-- son INSERT ... ON CONFLICT y un DELETE de normalización al final. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-viajes no trae migraciones de RBAC.
--
-- Aprobación Art. 9.5 (2026-11-21): alta de la clase `Viaje` en el subsistema
-- `Trips` ya existente y sus 4 actions, otorgada al aprobar la spec 013.

-- =====================================================================
--  1. Clase Viaje bajo el subsistema Trips (ya sembrado por 006)
-- =====================================================================
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, 'Viaje', 'Solicitudes de viaje del pasajero'
FROM subsistema s
WHERE s.nombre = 'Trips'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  2. Métodos/acciones de viaje (4)
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, v.metodo, v.action, v.descripcion
FROM (VALUES
  ('solicitarViaje', 'REQUEST_TRIP',  'Solicita un viaje con tarifa calculada en el servidor'),
  ('listarMisViajes', 'LIST_MY_TRIPS', 'Lista los viajes propios paginados'),
  ('obtenerViaje',    'GET_TRIP',      'Obtiene el detalle de un viaje propio'),
  ('cancelarViaje',   'CANCEL_TRIP',   'Cancela un viaje propio en estado SOLICITADO')
) AS v(metodo, action, descripcion)
JOIN clase c ON c.nombre = 'Viaje'
JOIN subsistema s ON s.id = c.subsistema_id AND s.nombre = 'Trips'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  3. Las 4 actions solo para Pasajero y Superusuario
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE m.action IN ('REQUEST_TRIP', 'LIST_MY_TRIPS', 'GET_TRIP', 'CANCEL_TRIP')
  AND p.nombre_perfil IN ('Pasajero', 'Superusuario')
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  4. Matriz determinista: revoca las 4 actions a cualquier perfil fuera de
--     {Pasajero, Superusuario}, para que un re-run de un seed futuro no conceda
--     permisos de más.
-- =====================================================================
DELETE FROM permiso_metodo pm
USING metodo m, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND m.action IN ('REQUEST_TRIP', 'LIST_MY_TRIPS', 'GET_TRIP', 'CANCEL_TRIP')
  AND pf.nombre_perfil NOT IN ('Pasajero', 'Superusuario');
