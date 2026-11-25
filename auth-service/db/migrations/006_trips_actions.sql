-- 006_trips_actions.sql — siembra la action GET_MY_CONTEXT (spec 010, api-viajes)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–005. Idempotente y hacia adelante: todo
-- son INSERT ... ON CONFLICT. El runner (scripts/db-migrate.mjs) ya envuelve el
-- archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-viajes no trae migraciones propias.
--
-- Aprobación Art. 9.5 (2026-11-18): alta del subsistema Trips, la clase Contexto
-- y la action GET_MY_CONTEXT, otorgada al aprobar la spec 010-motor-execute.

-- =====================================================================
--  1. Subsistema Trips
-- =====================================================================
INSERT INTO subsistema (nombre, descripcion)
VALUES ('Trips', 'Viajes, flota, zonas y pagos')
ON CONFLICT (nombre) DO NOTHING;

-- =====================================================================
--  2. Clase Contexto bajo Trips
-- =====================================================================
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, 'Contexto', 'Contexto de sesión del usuario'
FROM subsistema s
WHERE s.nombre = 'Trips'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  3. Método miContexto con la action pública GET_MY_CONTEXT
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, 'miContexto', 'GET_MY_CONTEXT', 'Contexto de sesión del usuario autenticado'
FROM clase c
JOIN subsistema s ON s.id = c.subsistema_id
WHERE s.nombre = 'Trips' AND c.nombre = 'Contexto'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  4. Permiso del método para los 9 perfiles
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE m.action = 'GET_MY_CONTEXT'
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;
