-- 012_rating_actions.sql — acciones de calificación (spec 016)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–011. Idempotente y hacia adelante: todo
-- son INSERT ... ON CONFLICT y un DELETE de normalización al final. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-viajes no trae migraciones de RBAC.
--
-- Aprobación Art. 9.5 (2026-11-22): clase `Calificacion` bajo el subsistema
-- `Trips` existente, 3 métodos/actions y 7 filas de permiso_metodo (2+2+3).

-- =====================================================================
--  1. Clase Calificacion bajo Trips (subsistema ya sembrado en el baseline)
-- =====================================================================
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, 'Calificacion', 'Calificaciones de viaje: nota, listado y caché (016)'
FROM subsistema s
WHERE s.nombre = 'Trips'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  2. Métodos/acciones (3) — nombres que refleja el motor sobre Trips.Calificacion
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, v.metodo, v.action, v.descripcion
FROM (VALUES
  ('calificarViaje',              'RATE_TRIP',         'Alta terminal de la nota del pasajero'),
  ('listarMisCalificaciones',     'LIST_MY_RATINGS',   'Notas propias paginadas'),
  ('obtenerCalificacionConductor','GET_DRIVER_RATING', 'Caché agregada del conductor')
) AS v(metodo, action, descripcion)
JOIN clase c ON c.nombre = 'Calificacion'
JOIN subsistema s ON s.id = c.subsistema_id AND s.nombre = 'Trips'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  3. Matriz determinista (7 permisos)
--     2 actions × {Pasajero, Superusuario} = 4
--     1 action  × {Superusuario, OperadorFlota, Soporte} = 3
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE (
    (m.action IN ('RATE_TRIP', 'LIST_MY_RATINGS')
     AND p.nombre_perfil IN ('Pasajero', 'Superusuario'))
    OR
    (m.action = 'GET_DRIVER_RATING'
     AND p.nombre_perfil IN ('Superusuario', 'OperadorFlota', 'Soporte'))
  )
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  4. Normalización: estas 3 actions quedan exactamente en la matriz anterior,
--     aunque un seed futuro conceda permisos de más. No afecta a 001–011.
-- =====================================================================
DELETE FROM permiso_metodo pm
USING metodo m, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND m.action IN ('RATE_TRIP', 'LIST_MY_RATINGS', 'GET_DRIVER_RATING')
  AND (
    (m.action IN ('RATE_TRIP', 'LIST_MY_RATINGS')
     AND pf.nombre_perfil NOT IN ('Pasajero', 'Superusuario'))
    OR
    (m.action = 'GET_DRIVER_RATING'
     AND pf.nombre_perfil NOT IN ('Superusuario', 'OperadorFlota', 'Soporte'))
  );
