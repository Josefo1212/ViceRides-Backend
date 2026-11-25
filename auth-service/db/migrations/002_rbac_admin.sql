-- 002_rbac_admin.sql — semilla del RBAC administrativo (spec 006)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni 001_security_actions.sql. Idempotente y reejecutable: todo
-- son INSERT ... ON CONFLICT y un DELETE de normalización al final. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- Aprobación Art. 9.5 (2026-11-18): el alta de las 13 acciones nuevas en el
-- catálogo metodo.action fue aprobada en la compuerta del Plan.

-- =====================================================================
--  1. Subsistema Security (por si 001 no corrió)
-- =====================================================================
INSERT INTO subsistema (nombre, descripcion)
VALUES ('Security', 'Identidad, sesiones, RBAC y catálogo geográfico')
ON CONFLICT (nombre) DO NOTHING;

-- =====================================================================
--  2. Los 9 perfiles (independientes y acumulables)
-- =====================================================================
INSERT INTO perfil (nombre_perfil, descripcion) VALUES
  ('Pasajero',        'Usuario que solicita viajes'),
  ('ClienteDelivery', 'Usuario que pide entregas de delivery'),
  ('Conductor',       'Usuario que presta el servicio de viaje'),
  ('Repartidor',      'Usuario que realiza entregas de delivery'),
  ('Comercio',        'Comercio que publica productos y recibe pedidos'),
  ('OperadorFlota',   'Administra una flota de vehículos'),
  ('Soporte',         'Personal de soporte al usuario (backoffice)'),
  ('Auditor',         'Personal de auditoría (backoffice)'),
  ('Superusuario',    'Acceso total al sistema')
ON CONFLICT (nombre_perfil) DO NOTHING;

-- =====================================================================
--  3. Clases Catalogo y Asignacion bajo Security (001 creó Perfil)
-- =====================================================================
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, v.nombre, v.descripcion
FROM subsistema s
CROSS JOIN (VALUES
  ('Catalogo',   'Lectura del catálogo de subsistemas, clases y acciones'),
  ('Asignacion', 'Asignación administrada de perfiles a usuarios')
) AS v(nombre, descripcion)
WHERE s.nombre = 'Security'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  4. Métodos/acciones nuevas de 006 (13)
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, v.metodo, v.action, v.descripcion
FROM (VALUES
  ('Catalogo',   'listarSubsistemas',         'LIST_SUBSYSTEMS',       'Lista los subsistemas del catálogo'),
  ('Catalogo',   'listarAcciones',            'LIST_ACTIONS',          'Lista las acciones del catálogo'),
  ('Perfil',     'listarPerfiles',            'LIST_PROFILES',         'Lista los perfiles con su uso'),
  ('Perfil',     'crearPerfil',               'CREATE_PROFILE',        'Crea un perfil con sus permisos base'),
  ('Perfil',     'editarPerfil',              'EDIT_PROFILE',          'Edita el nombre y la descripción de un perfil'),
  ('Perfil',     'cambiarEstadoPerfil',       'SET_PROFILE_ACTIVE',    'Activa o desactiva un perfil'),
  ('Perfil',     'listarPermisos',            'LIST_PERMISSIONS',      'Lista el catálogo con lo asignado al perfil'),
  ('Perfil',     'concederPermiso',           'GRANT_PERMISSION',      'Concede una acción a un perfil'),
  ('Perfil',     'revocarPermiso',            'REVOKE_PERMISSION',     'Revoca una acción de un perfil'),
  ('Perfil',     'activarMiPerfil',           'ACTIVATE_MY_PROFILE',   'El usuario activa un perfil auto-asignable'),
  ('Perfil',     'desactivarMiPerfil',        'DEACTIVATE_MY_PROFILE', 'El usuario desactiva un perfil auto-asignable'),
  ('Asignacion', 'establecerPerfilesUsuario', 'SET_USER_PROFILES',     'Reemplaza el conjunto de perfiles de un usuario'),
  ('Asignacion', 'listarPerfilesDeUsuario',   'LIST_USER_PROFILES',    'Lista los perfiles de un usuario')
) AS v(clase, metodo, action, descripcion)
JOIN clase c ON c.nombre = v.clase
JOIN subsistema s ON s.id = c.subsistema_id AND s.nombre = 'Security'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  5. Permisos base de sesión para los 9 perfiles
--     GET_MY_PROFILE + auto-asignación (FR-011/FR-012, HU-005): todo usuario
--     autenticado puede ver su perfil y activar/desactivar sus perfiles
--     auto-asignables, sin importar el conjunto que tenga en ese momento.
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE m.action IN ('GET_MY_PROFILE', 'ACTIVATE_MY_PROFILE', 'DEACTIVATE_MY_PROFILE')
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  6. Superusuario recibe TODOS los métodos del subsistema Security
--     ("acceso a todo" = conceder cada método explícitamente; sin comodín).
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
JOIN clase c ON c.id = m.clase_id
JOIN subsistema s ON s.id = c.subsistema_id
WHERE p.nombre_perfil = 'Superusuario'
  AND s.nombre = 'Security'
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  7. Matriz determinista: la administración es exclusiva de Superusuario.
--     Revoca de cualquier otro perfil las 11 acciones de administración, para
--     que un re-run de un seed futuro no conceda administración a nadie más.
--     NO revoca los permisos base de sesión (paso 5).
-- =====================================================================
DELETE FROM permiso_metodo pm
USING metodo m, clase c, subsistema s, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND c.id = m.clase_id
  AND s.id = c.subsistema_id
  AND s.nombre = 'Security'
  AND m.action IN (
    'LIST_SUBSYSTEMS', 'LIST_ACTIONS',
    'LIST_PROFILES', 'CREATE_PROFILE', 'EDIT_PROFILE', 'SET_PROFILE_ACTIVE',
    'LIST_PERMISSIONS', 'GRANT_PERMISSION', 'REVOKE_PERMISSION',
    'SET_USER_PROFILES', 'LIST_USER_PROFILES'
  )
  AND pf.nombre_perfil <> 'Superusuario';
