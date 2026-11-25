-- 005_menu_perfil.sql — siembra la action GET_MY_MENU (spec 009)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml, 001_security_actions.sql ni 002_rbac_admin.sql. Idempotente y
-- reejecutable: todo son INSERT ... ON CONFLICT. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- Aprobación Art. 9.5 (2026-11-18): el alta de la acción GET_MY_MENU en el
-- catálogo metodo.action fue autorizada por el responsable al aceptar la opción
-- A (endpoint de menú por perfil) en la compuerta de la spec 009.
--
-- NO siembra datos de navegación (opcion/permiso_opcion): su diseño es la spec
-- 009-navegacion-perfiles (backoffice), diferida. Hasta entonces GET_MY_MENU
-- responde { options: [] }.

-- =====================================================================
--  1. Subsistema Security (por si 001/002 no corrieron)
-- =====================================================================
INSERT INTO subsistema (nombre, descripcion)
VALUES ('Security', 'Identidad, sesiones, RBAC y catálogo geográfico')
ON CONFLICT (nombre) DO NOTHING;

-- =====================================================================
--  2. Clase Menu bajo Security (001 creó Perfil; 002, Catalogo y Asignacion)
-- =====================================================================
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, 'Menu', 'Menú de opciones del usuario por perfil'
FROM subsistema s
WHERE s.nombre = 'Security'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  3. Método miMenu con la action pública GET_MY_MENU
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, 'miMenu', 'GET_MY_MENU', 'Opciones de menú de los perfiles de la sesión'
FROM clase c
JOIN subsistema s ON s.id = c.subsistema_id
WHERE s.nombre = 'Security' AND c.nombre = 'Menu'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  4. Permiso base de sesión para los 9 perfiles (incluido Superusuario)
--     Ver el propio menú (FR-007) es base de todo perfil, igual que
--     GET_MY_PROFILE.
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE m.action = 'GET_MY_MENU'
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;
