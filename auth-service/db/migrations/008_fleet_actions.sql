-- 008_fleet_actions.sql — siembra las actions de flota (spec 012, api-viajes)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–007. Idempotente y hacia adelante: todo
-- son INSERT ... ON CONFLICT y DELETE de normalización al final. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-viajes no trae migraciones de RBAC.
--
-- Aprobación Art. 9.5 (2026-11-19): alta del subsistema Fleet, las clases
-- Conductor/Vehiculo y sus 7 actions, otorgada al aprobar la spec 012-flota.

-- =====================================================================
--  1. Subsistema Fleet
-- =====================================================================
INSERT INTO subsistema (nombre, descripcion)
VALUES ('Fleet', 'Conductores y vehículos')
ON CONFLICT (nombre) DO NOTHING;

-- =====================================================================
--  2. Clases Conductor y Vehiculo bajo Fleet
-- =====================================================================
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, v.nombre, v.descripcion
FROM (VALUES
  ('Conductor', 'Conductores y su disponibilidad'),
  ('Vehiculo',  'Vehículos asignados a los conductores')
) AS v(nombre, descripcion)
JOIN subsistema s ON s.nombre = 'Fleet'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  3. Métodos/acciones de flota (7)
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, v.metodo, v.action, v.descripcion
FROM (VALUES
  ('Conductor', 'listarConductores',      'LIST_DRIVERS',      'Lista los conductores con su vehículo y estado'),
  ('Conductor', 'crearConductor',         'CREATE_DRIVER',     'Da de alta un conductor para un usuario'),
  ('Conductor', 'editarConductor',        'EDIT_DRIVER',       'Edita la licencia o disponibilidad de un conductor'),
  ('Conductor', 'cambiarEstadoConductor', 'SET_DRIVER_ACTIVE', 'Activa o desactiva un conductor (baja lógica)'),
  ('Vehiculo',  'crearVehiculo',          'CREATE_VEHICLE',    'Da de alta el vehículo de un conductor'),
  ('Vehiculo',  'editarVehiculo',         'EDIT_VEHICLE',      'Edita los datos del vehículo de un conductor'),
  ('Vehiculo',  'cambiarEstadoVehiculo',  'SET_VEHICLE_ACTIVE', 'Activa o desactiva un vehículo (baja lógica)')
) AS v(clase, metodo, action, descripcion)
JOIN clase c ON c.nombre = v.clase
JOIN subsistema s ON s.id = c.subsistema_id AND s.nombre = 'Fleet'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  4. LIST_DRIVERS para Superusuario, OperadorFlota, Soporte y Auditor
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE m.action = 'LIST_DRIVERS'
  AND p.nombre_perfil IN ('Superusuario', 'OperadorFlota', 'Soporte', 'Auditor')
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  5. Las 6 de administración solo para Superusuario y OperadorFlota
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE m.action IN (
    'CREATE_DRIVER', 'EDIT_DRIVER', 'SET_DRIVER_ACTIVE',
    'CREATE_VEHICLE', 'EDIT_VEHICLE', 'SET_VEHICLE_ACTIVE'
  )
  AND p.nombre_perfil IN ('Superusuario', 'OperadorFlota')
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  6. Matriz determinista: revoca las 6 de administración a cualquier perfil
--     fuera de {Superusuario, OperadorFlota} y LIST_DRIVERS a cualquier perfil
--     fuera de {Superusuario, OperadorFlota, Soporte, Auditor}, para que un
--     re-run de un seed futuro no conceda permisos de más.
-- =====================================================================
DELETE FROM permiso_metodo pm
USING metodo m, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND m.action IN (
    'CREATE_DRIVER', 'EDIT_DRIVER', 'SET_DRIVER_ACTIVE',
    'CREATE_VEHICLE', 'EDIT_VEHICLE', 'SET_VEHICLE_ACTIVE'
  )
  AND pf.nombre_perfil NOT IN ('Superusuario', 'OperadorFlota');

DELETE FROM permiso_metodo pm
USING metodo m, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND m.action = 'LIST_DRIVERS'
  AND pf.nombre_perfil NOT IN ('Superusuario', 'OperadorFlota', 'Soporte', 'Auditor');
