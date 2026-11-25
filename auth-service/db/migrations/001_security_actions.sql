-- 001_security_actions.sql — siembra la action GET_MY_PROFILE (spec 004)
--
-- Idempotente y autosuficiente: la BD de desarrollo no trae las filas semilla
-- del baseline, así que asegura el catálogo RBAC mínimo y luego inserta la
-- action del motor de reflexión. Solo hacia adelante (Art. 2.1); NO altera el
-- esquema de db/init.sql. El runner ya envuelve el archivo en una transacción.

-- 1. Subsistema Security
INSERT INTO subsistema (nombre, descripcion)
VALUES ('Security', 'Identidad, sesiones, RBAC y catálogo geográfico')
ON CONFLICT (nombre) DO NOTHING;

-- 2. Perfiles del baseline
INSERT INTO perfil (nombre_perfil, descripcion) VALUES
  ('Pasajero', 'Usuario que solicita viajes'),
  ('Conductor', 'Usuario que presta el servicio de viaje'),
  ('OperadorFlota', 'Administra una flota de vehículos'),
  ('Superusuario', 'Acceso total al sistema')
ON CONFLICT (nombre_perfil) DO NOTHING;

-- 3. Clase Perfil bajo Security
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, 'Perfil', 'Datos del perfil del usuario autenticado'
FROM subsistema s
WHERE s.nombre = 'Security'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- 4. Método miPerfil con la action pública GET_MY_PROFILE
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, 'miPerfil', 'GET_MY_PROFILE', 'Datos públicos del usuario autenticado'
FROM clase c
JOIN subsistema s ON s.id = c.subsistema_id
WHERE s.nombre = 'Security' AND c.nombre = 'Perfil'
ON CONFLICT (action) DO NOTHING;

-- 5. Permiso del método para los cuatro perfiles
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE p.nombre_perfil IN ('Pasajero', 'Conductor', 'OperadorFlota', 'Superusuario')
  AND m.action = 'GET_MY_PROFILE'
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;
