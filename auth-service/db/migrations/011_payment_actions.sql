-- 011_payment_actions.sql — acciones de pago (spec 015)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–010. Idempotente y hacia adelante: todo
-- son INSERT ... ON CONFLICT y un DELETE de normalización al final. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-viajes no trae migraciones de RBAC.
--
-- Aprobación Art. 9.5 (2026-11-22): clase `Pago` bajo el subsistema `Trips`
-- existente, 5 métodos/actions y 12 filas de permiso_metodo (2+2+2+3+3).

-- =====================================================================
--  1. Clase Pago bajo Trips (subsistema ya sembrado en el baseline)
-- =====================================================================
INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, 'Pago', 'Pagos de viaje: alta, consulta y cierre manual (015)'
FROM subsistema s
WHERE s.nombre = 'Trips'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  2. Métodos/acciones (5) — nombres que refleja el motor sobre Trips.Pago
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, v.metodo, v.action, v.descripcion
FROM (VALUES
  ('crearPago',     'CREATE_PAYMENT',    'Alta de pago PENDIENTE con Idempotency-Key'),
  ('listarMisPagos','LIST_MY_PAYMENTS',  'Listado paginado de los pagos propios'),
  ('obtenerPago',   'GET_PAYMENT',       'Detalle de un pago propio'),
  ('confirmarPago', 'CONFIRM_PAYMENT',   'Cierre de un pago a APROBADO'),
  ('rechazarPago',  'REJECT_PAYMENT',    'Cierre de un pago a RECHAZADO')
) AS v(metodo, action, descripcion)
JOIN clase c ON c.nombre = 'Pago'
JOIN subsistema s ON s.id = c.subsistema_id AND s.nombre = 'Trips'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  3. Matriz determinista (12 permisos)
--     3 actions × {Pasajero, Superusuario} = 6
--     2 actions × {Superusuario, OperadorFlota, Soporte} = 6
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE (
    (m.action IN ('CREATE_PAYMENT', 'LIST_MY_PAYMENTS', 'GET_PAYMENT')
     AND p.nombre_perfil IN ('Pasajero', 'Superusuario'))
    OR
    (m.action IN ('CONFIRM_PAYMENT', 'REJECT_PAYMENT')
     AND p.nombre_perfil IN ('Superusuario', 'OperadorFlota', 'Soporte'))
  )
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  4. Normalización: estas 5 actions quedan exactamente en la matriz anterior,
--     aunque un seed futuro conceda permisos de más. No afecta a 001–010.
-- =====================================================================
DELETE FROM permiso_metodo pm
USING metodo m, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND m.action IN (
    'CREATE_PAYMENT', 'LIST_MY_PAYMENTS', 'GET_PAYMENT',
    'CONFIRM_PAYMENT', 'REJECT_PAYMENT'
  )
  AND (
    (m.action IN ('CREATE_PAYMENT', 'LIST_MY_PAYMENTS', 'GET_PAYMENT')
     AND pf.nombre_perfil NOT IN ('Pasajero', 'Superusuario'))
    OR
    (m.action IN ('CONFIRM_PAYMENT', 'REJECT_PAYMENT')
     AND pf.nombre_perfil NOT IN ('Superusuario', 'OperadorFlota', 'Soporte'))
  );
