-- 010_cycle_trip_actions.sql — siembra las actions del ciclo de viaje (spec 014)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–009. Idempotente y hacia adelante: todo
-- son INSERT ... ON CONFLICT y un DELETE de normalización al final. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-viajes no trae migraciones de RBAC.
--
-- Aprobación Art. 9.5 (2026-11-21): 5 methods bajo la clase `Viaje` ya existente
-- en el subsistema `Trips` y 11 filas de permiso_metodo, otorgadas al aprobar
-- la spec 014. No se crean subsistemas ni clases nuevas.

-- =====================================================================
--  1. Métodos/acciones del ciclo (5) — la clase Viaje la sembró 009
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, v.metodo, v.action, v.descripcion
FROM (VALUES
  ('listarViajesConductor', 'LIST_MY_DRIVER_TRIPS', 'Lista los viajes asignados al conductor del JWT'),
  ('iniciarViaje',          'START_TRIP',           'Inicia un viaje asignado en estado SOLICITADO'),
  ('finalizarViaje',        'END_TRIP',             'Finaliza un viaje en curso'),
  ('cancelarPorConductor',  'CANCEL_TRIP_BY_DRIVER','Cancela un viaje propio por el conductor'),
  ('cancelarPorSistema',    'CANCEL_TRIP_BY_SYSTEM','Cancela un viaje por operación (baja lógica)')
) AS v(metodo, action, descripcion)
JOIN clase c ON c.nombre = 'Viaje'
JOIN subsistema s ON s.id = c.subsistema_id AND s.nombre = 'Trips'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  2. Matriz determinista (11 permisos)
--     4 actions × {Conductor, Superusuario} = 8
--     1 action  × {Superusuario, OperadorFlota, Soporte} = 3
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE (
    (m.action IN ('LIST_MY_DRIVER_TRIPS', 'START_TRIP', 'END_TRIP', 'CANCEL_TRIP_BY_DRIVER')
     AND p.nombre_perfil IN ('Conductor', 'Superusuario'))
    OR
    (m.action = 'CANCEL_TRIP_BY_SYSTEM'
     AND p.nombre_perfil IN ('Superusuario', 'OperadorFlota', 'Soporte'))
  )
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  3. Normalización: estas 5 actions quedan exactamente en la matriz anterior,
--     aunque un seed futuro conceda permisos de más. No afecta a 001–009.
-- =====================================================================
DELETE FROM permiso_metodo pm
USING metodo m, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND m.action IN ('LIST_MY_DRIVER_TRIPS', 'START_TRIP', 'END_TRIP', 'CANCEL_TRIP_BY_DRIVER', 'CANCEL_TRIP_BY_SYSTEM')
  AND (
    (m.action IN ('LIST_MY_DRIVER_TRIPS', 'START_TRIP', 'END_TRIP', 'CANCEL_TRIP_BY_DRIVER')
     AND pf.nombre_perfil NOT IN ('Conductor', 'Superusuario'))
    OR
    (m.action = 'CANCEL_TRIP_BY_SYSTEM'
     AND pf.nombre_perfil NOT IN ('Superusuario', 'OperadorFlota', 'Soporte'))
  );
