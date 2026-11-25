-- 007_zona_actions.sql — siembra las actions de zona (spec 011, api-viajes)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–006. Idempotente y hacia adelante: todo
-- son INSERT ... ON CONFLICT y un DELETE de normalización al final. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-viajes no trae migraciones de RBAC.
--
-- Aprobación Art. 9.5 (2026-11-19): alta de la clase Zona y sus 4 actions,
-- otorgada al aprobar la spec 011-zonas.

-- =====================================================================
--  1. Subsistema Trips (por si 006 no corrió)
-- =====================================================================
INSERT INTO subsistema (nombre, descripcion)
VALUES ('Trips', 'Viajes, flota, zonas y pagos')
ON CONFLICT (nombre) DO NOTHING;

-- =====================================================================
--  2. Clase Zona bajo Trips
-- =====================================================================
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, 'Zona', 'Zonas operativas por ciudad'
FROM subsistema s
WHERE s.nombre = 'Trips'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  3. Métodos/acciones de zona (4)
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, v.metodo, v.action, v.descripcion
FROM (VALUES
  ('listarZonas',        'LIST_ZONES',      'Lista las zonas con su ciudad y estado'),
  ('crearZona',          'CREATE_ZONE',     'Da de alta una zona en una ciudad'),
  ('editarZona',         'EDIT_ZONE',       'Renombra una zona existente'),
  ('cambiarEstadoZona',  'SET_ZONE_ACTIVE', 'Activa o desactiva una zona (baja lógica)')
) AS v(metodo, action, descripcion)
JOIN clase c ON c.nombre = 'Zona'
JOIN subsistema s ON s.id = c.subsistema_id AND s.nombre = 'Trips'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  4. LIST_ZONES para los 9 perfiles (todo usuario autenticado lista zonas)
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE m.action = 'LIST_ZONES'
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  5. Administración exclusiva de Superusuario
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE p.nombre_perfil = 'Superusuario'
  AND m.action IN ('CREATE_ZONE', 'EDIT_ZONE', 'SET_ZONE_ACTIVE')
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  6. Matriz determinista: revoca las 3 acciones de administración a
--     cualquier perfil distinto de Superusuario, para que un re-run de un
--     seed futuro no conceda administración a nadie más.
-- =====================================================================
DELETE FROM permiso_metodo pm
USING metodo m, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND m.action IN ('CREATE_ZONE', 'EDIT_ZONE', 'SET_ZONE_ACTIVE')
  AND pf.nombre_perfil <> 'Superusuario';
