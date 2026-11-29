-- 014_delivery_calificar.sql — action de calificación de delivery (api-delivery)
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). No toca db/init.sql,
-- db/schema.dbml ni las migraciones 001–013. Idempotente y hacia adelante;
-- el runner (scripts/db-migrate.mjs) ya envuelve el archivo en una transacción.
--
-- El catálogo RBAC (subsistema/clase/metodo/permiso_metodo) solo lo escribe
-- auth-service (Art. 1.3): api-delivery no trae migraciones de RBAC.
--
-- Alcance aprobado: una action nueva, `CALIFICAR_PEDIDO`, con dos permisos
-- (ClienteDelivery y Superusuario). Catálogo esperado: 60 methods y 181
-- permisos (desde 59/179 de la migración 013). También se ajusta la descripción
-- de `ASIGNAR_REPARTIDOR` para reflejar que ya no mueve el pedido a EN_CURSO.

-- =====================================================================
--  1. Método nuevo; el nombre coincide con el BO reflejable
-- =====================================================================
INSERT INTO metodo (clase_id, nombre, action, descripcion)
SELECT c.id,
       'calificar',
       'CALIFICAR_PEDIDO',
       'Calificación del pedido completado por su dueño (1..5)'
FROM clase c
JOIN subsistema s ON s.id = c.subsistema_id
WHERE s.nombre = 'Delivery'
  AND c.nombre = 'Pedidos'
ON CONFLICT (action) DO UPDATE
SET nombre = EXCLUDED.nombre,
    descripcion = EXCLUDED.descripcion;

-- La asignación ahora registra fecha_asignacion y conserva SOLICITADO;
-- EN_CURSO se alcanza con CAMBIAR_ESTADO_PEDIDO (alineado con la spec 013
-- de api-viajes).
UPDATE metodo
SET descripcion = 'Asignación del repartidor; el pedido sigue SOLICITADO hasta EN_CURSO'
WHERE action = 'ASIGNAR_REPARTIDOR';

-- =====================================================================
--  2. Matriz determinista: solo el dueño y la administración
-- =====================================================================
INSERT INTO permiso_metodo (perfil_id, metodo_id)
SELECT p.id, m.id
FROM perfil p
CROSS JOIN metodo m
WHERE m.action = 'CALIFICAR_PEDIDO'
  AND p.nombre_perfil IN ('ClienteDelivery', 'Superusuario')
ON CONFLICT (perfil_id, metodo_id) DO NOTHING;

-- Normalización frente a seeds futuros: ningún otro perfil hereda la action.
DELETE FROM permiso_metodo pm
USING metodo m, perfil p
WHERE pm.metodo_id = m.id
  AND pm.perfil_id = p.id
  AND m.action = 'CALIFICAR_PEDIDO'
  AND p.nombre_perfil NOT IN ('ClienteDelivery', 'Superusuario');
