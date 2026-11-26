-- 013_delivery_actions.sql — siembra las actions de delivery (spec 020, api-delivery)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–012. Idempotente y hacia adelante: todo
-- son INSERT ... ON CONFLICT y un DELETE de normalización al final. El runner
-- (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-delivery no trae migraciones de RBAC.
--
-- Aprobación Art. 9.5 (2026-11-26): la DML de Q1 aprobó solo
-- GET_DELIVERY_CONTEXT (45/131 desde 44/122). El responsable autorizó continuar
-- T-015 con los 15 descriptores ya implementados: 59 methods y 179
-- permisos (122 + 57). Matriz por action:
--   · 3 actions × 9 perfiles = 27  (contexto y lecturas de catálogo)
--   · 5 actions × {ClienteDelivery, Superusuario} = 10 (pedidos y direcciones propias)
--   · 3 actions × {Repartidor, Superusuario, OperadorFlota, Soporte} = 12 (operación)
--   · 1 action  × {Comercio, Superusuario, Soporte} = 3 (pedidos por comercio)
--   · 2 actions × {Repartidor, Superusuario} = 4 (estado del repartidor)
--   · 1 action  × {Superusuario} = 1 (alta de comercio)
-- Total 27 + 10 + 12 + 3 + 4 + 1 = 57 permisos nuevos.

-- =====================================================================
--  1. Subsistema Delivery y sus 5 clases (nombres que refleja el motor)
-- =====================================================================
INSERT INTO subsistema (nombre, descripcion)
VALUES ('Delivery', 'Pedidos, comercios, repartidores y direcciones de entrega')
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO clase (subsistema_id, nombre, descripcion)
SELECT s.id, v.clase, v.descripcion
FROM (VALUES
  ('Contexto',     'Contexto de sesión del usuario autenticado'),
  ('Pedidos',      'Pedidos de delivery sobre MongoDB'),
  ('Comercios',    'Catálogo de comercios propio de delivery'),
  ('Repartidores', 'Estado operativo del repartidor'),
  ('Direcciones',  'Direcciones de entrega por usuario')
) AS v(clase, descripcion)
JOIN subsistema s ON s.nombre = 'Delivery'
ON CONFLICT (subsistema_id, nombre) DO NOTHING;

-- =====================================================================
--  2. Métodos/acciones (15) — el nombre del método coincide con el BO
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id, v.metodo, v.action, v.descripcion
FROM (VALUES
  ('Contexto',     'miContexto',                'GET_DELIVERY_CONTEXT',                  'Contexto de sesión de delivery'),
  ('Pedidos',      'crear',                     'CREAR_PEDIDO',                          'Alta de pedido con el email del JWT como cliente'),
  ('Pedidos',      'obtener',                   'OBTENER_PEDIDO',                        'Detalle de un pedido propio'),
  ('Pedidos',      'listarMios',                'LISTAR_MIS_PEDIDOS',                    'Listado de los pedidos del usuario del JWT'),
  ('Pedidos',      'listarPorComercio',         'LISTAR_PEDIDOS_POR_COMERCIO',           'Pedidos de un comercio por su ObjectId'),
  ('Pedidos',      'listarPorEstado',           'LISTAR_PEDIDOS_POR_ESTADO',             'Pedidos filtrados por estado operativo'),
  ('Pedidos',      'cambiarEstado',             'CAMBIAR_ESTADO_PEDIDO',                 'Cambio de estado con cancelado_por obligatorio'),
  ('Pedidos',      'asignarRepartidor',         'ASIGNAR_REPARTIDOR',                    'Asignación del repartidor y paso a EN_CURSO'),
  ('Comercios',    'crear',                     'CREAR_COMERCIO',                        'Alta de comercio con baja lógica por activo'),
  ('Comercios',    'listarActivos',             'LISTAR_COMERCIOS_ACTIVOS',              'Catálogo de comercios activos'),
  ('Comercios',    'buscarPorNombre',           'BUSCAR_COMERCIO',                       'Consulta de comercio por nombre'),
  ('Repartidores', 'miEstado',                  'MI_ESTADO_REPARTIDOR',                  'Estado operativo del repartidor del JWT'),
  ('Repartidores', 'actualizarDisponibilidad',  'ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR',  'Disponibilidad del repartidor del JWT'),
  ('Direcciones',  'listarMias',                'LISTAR_MIS_DIRECCIONES',                'Direcciones de entrega del usuario del JWT'),
  ('Direcciones',  'agregar',                   'AGREGAR_DIRECCION',                     'Alta de dirección de entrega por usuario')
) AS v(clase, metodo, action, descripcion)
JOIN clase c ON c.nombre = v.clase
JOIN subsistema s ON s.id = c.subsistema_id AND s.nombre = 'Delivery'
ON CONFLICT (action) DO NOTHING;

-- =====================================================================
--  3. Matriz determinista (57 permisos nuevos)
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE (
    -- Lectura de contexto y catálogo: todo usuario autenticado (9 perfiles).
    m.action IN ('GET_DELIVERY_CONTEXT', 'LISTAR_COMERCIOS_ACTIVOS', 'BUSCAR_COMERCIO')
    -- Pedidos y direcciones propios: dueño + administración.
    OR (
      m.action IN ('CREAR_PEDIDO', 'OBTENER_PEDIDO', 'LISTAR_MIS_PEDIDOS',
                   'LISTAR_MIS_DIRECCIONES', 'AGREGAR_DIRECCION')
      AND p.nombre_perfil IN ('ClienteDelivery', 'Superusuario')
    )
    -- Operación de pedidos: repartidor, administración, flota y soporte.
    OR (
      m.action IN ('LISTAR_PEDIDOS_POR_ESTADO', 'CAMBIAR_ESTADO_PEDIDO', 'ASIGNAR_REPARTIDOR')
      AND p.nombre_perfil IN ('Repartidor', 'Superusuario', 'OperadorFlota', 'Soporte')
    )
    -- Consulta por comercio: el comercio, administración y soporte.
    OR (
      m.action = 'LISTAR_PEDIDOS_POR_COMERCIO'
      AND p.nombre_perfil IN ('Comercio', 'Superusuario', 'Soporte')
    )
    -- Estado y disponibilidad del repartidor del JWT.
    OR (
      m.action IN ('MI_ESTADO_REPARTIDOR', 'ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR')
      AND p.nombre_perfil IN ('Repartidor', 'Superusuario')
    )
    -- Alta de comercio: administración, igual que CREATE_ZONE en 007.
    OR (m.action = 'CREAR_COMERCIO' AND p.nombre_perfil = 'Superusuario')
  )
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- =====================================================================
--  4. Normalización: las 15 actions quedan exactamente en la matriz anterior,
--     aunque un seed futuro conceda permisos de más. No afecta a 001–012.
-- =====================================================================
DELETE FROM permiso_metodo pm
USING metodo m, perfil pf
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = pf.id
  AND m.action IN (
    'GET_DELIVERY_CONTEXT', 'CREAR_PEDIDO', 'OBTENER_PEDIDO', 'LISTAR_MIS_PEDIDOS',
    'LISTAR_PEDIDOS_POR_COMERCIO', 'LISTAR_PEDIDOS_POR_ESTADO', 'CAMBIAR_ESTADO_PEDIDO',
    'ASIGNAR_REPARTIDOR', 'CREAR_COMERCIO', 'LISTAR_COMERCIOS_ACTIVOS', 'BUSCAR_COMERCIO',
    'MI_ESTADO_REPARTIDOR', 'ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR',
    'LISTAR_MIS_DIRECCIONES', 'AGREGAR_DIRECCION'
  )
  AND NOT (
    m.action IN ('GET_DELIVERY_CONTEXT', 'LISTAR_COMERCIOS_ACTIVOS', 'BUSCAR_COMERCIO')
    OR (
      m.action IN ('CREAR_PEDIDO', 'OBTENER_PEDIDO', 'LISTAR_MIS_PEDIDOS',
                   'LISTAR_MIS_DIRECCIONES', 'AGREGAR_DIRECCION')
      AND pf.nombre_perfil IN ('ClienteDelivery', 'Superusuario')
    )
    OR (
      m.action IN ('LISTAR_PEDIDOS_POR_ESTADO', 'CAMBIAR_ESTADO_PEDIDO', 'ASIGNAR_REPARTIDOR')
      AND pf.nombre_perfil IN ('Repartidor', 'Superusuario', 'OperadorFlota', 'Soporte')
    )
    OR (
      m.action = 'LISTAR_PEDIDOS_POR_COMERCIO'
      AND pf.nombre_perfil IN ('Comercio', 'Superusuario', 'Soporte')
    )
    OR (
      m.action IN ('MI_ESTADO_REPARTIDOR', 'ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR')
      AND pf.nombre_perfil IN ('Repartidor', 'Superusuario')
    )
    OR (m.action = 'CREAR_COMERCIO' AND pf.nombre_perfil = 'Superusuario')
  );
