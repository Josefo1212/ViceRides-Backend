-- =====================================================================
-- dw_consultas.sql — Consultas de demostracion del Data Warehouse
-- Cada una muestra una perspectiva distinta y usa las dos aplicaciones.
-- Ejecutar sobre la base del DW (despues de cargar datos con el ETL).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. INDICADOR GENERAL (resumen)
--    Operaciones, cancelaciones, ingresos y calificacion por mes y servicio.
-- ---------------------------------------------------------------------
SELECT * FROM vw_resumen_mensual ORDER BY anio, mes, tipo_servicio;

-- ---------------------------------------------------------------------
-- 2. ROLL-UP (de lo detallado a lo agregado)
--    Ingresos en USD por anio > trimestre > mes, con subtotales y total general.
--    Las filas con trimestre o mes en NULL son los subtotales; la ultima es el total.
-- ---------------------------------------------------------------------
SELECT anio, trimestre, mes,
       count(*)        AS operaciones,
       sum(monto_usd)  AS ingresos_usd
FROM vw_operaciones
WHERE es_exitoso
GROUP BY ROLLUP (anio, trimestre, mes)
ORDER BY anio, trimestre, mes;

-- ---------------------------------------------------------------------
-- 3. DRILL-DOWN (de lo agregado al detalle)
--    Nivel 1: ingresos por ciudad de origen. Nivel 2: la zona dentro de una ciudad.
-- ---------------------------------------------------------------------
SELECT origen_ciudad, sum(monto_usd) AS ingresos_usd
FROM vw_operaciones
WHERE es_exitoso AND origen_ciudad <> 'NO APLICA'
GROUP BY origen_ciudad
ORDER BY ingresos_usd DESC;

SELECT origen_zona, tipo_servicio, count(*) AS operaciones, sum(monto_usd) AS ingresos_usd
FROM vw_operaciones
WHERE es_exitoso AND origen_ciudad = 'Maracaibo'        -- cambiar por la ciudad elegida
GROUP BY origen_zona, tipo_servicio
ORDER BY ingresos_usd DESC;

-- ---------------------------------------------------------------------
-- 4. SLICE (fijar una dimension)
--    Solo Delivery: los comercios con mas ventas.
-- ---------------------------------------------------------------------
SELECT proveedor AS comercio, rubro, count(*) AS pedidos,
       sum(monto_usd) AS ventas_usd, round(avg(calificacion), 2) AS calificacion
FROM vw_operaciones
WHERE tipo_servicio = 'DELIVERY' AND es_exitoso
GROUP BY proveedor, rubro
ORDER BY ventas_usd DESC
LIMIT 10;

-- ---------------------------------------------------------------------
-- 5. DICE (filtrar varias dimensiones a la vez)
--    Operaciones nocturnas de fin de semana pagadas con medio digital.
-- ---------------------------------------------------------------------
SELECT tipo_servicio, metodo_pago, count(*) AS operaciones, sum(monto_usd) AS ingresos_usd
FROM vw_operaciones
WHERE franja = 'NOCHE' AND es_fin_de_semana AND tipo_pago = 'DIGITAL' AND es_exitoso
GROUP BY tipo_servicio, metodo_pago
ORDER BY operaciones DESC;

-- ---------------------------------------------------------------------
-- 6. CRUCE ENTRE APLICACIONES (llave comun: email)
--    Clientes que usan ambos servicios y cuanto gastan en cada uno.
-- ---------------------------------------------------------------------
SELECT usuario_email, viajes, pedidos, gasto_viajes_usd, gasto_delivery_usd,
       gasto_viajes_usd + gasto_delivery_usd AS gasto_total_usd
FROM (
  SELECT usuario_email,
         count(*) FILTER (WHERE tipo_servicio = 'VIAJE')    AS viajes,
         count(*) FILTER (WHERE tipo_servicio = 'DELIVERY') AS pedidos,
         COALESCE(sum(monto_usd) FILTER (WHERE tipo_servicio = 'VIAJE'    AND es_exitoso), 0) AS gasto_viajes_usd,
         COALESCE(sum(monto_usd) FILTER (WHERE tipo_servicio = 'DELIVERY' AND es_exitoso), 0) AS gasto_delivery_usd
  FROM vw_operaciones
  GROUP BY usuario_email
  HAVING count(DISTINCT tipo_servicio) = 2
) t
ORDER BY gasto_total_usd DESC;

-- ---------------------------------------------------------------------
-- 7. CANCELACIONES: quien cancela y en que servicio
-- ---------------------------------------------------------------------
SELECT tipo_servicio, cancelado_por, count(*) AS cancelaciones,
       round(100.0 * count(*) / sum(count(*)) OVER (PARTITION BY tipo_servicio), 1) AS pct_del_servicio
FROM vw_operaciones
WHERE estado_homologado = 'CANCELADA'
GROUP BY tipo_servicio, cancelado_por
ORDER BY tipo_servicio, cancelaciones DESC;

-- ---------------------------------------------------------------------
-- 8. HORAS PICO: demanda y tiempo de espera por hora del dia
-- ---------------------------------------------------------------------
SELECT hora, franja, es_hora_pico,
       sum(operaciones) FILTER (WHERE tipo_servicio = 'VIAJE')    AS viajes,
       sum(operaciones) FILTER (WHERE tipo_servicio = 'DELIVERY') AS pedidos,
       round(avg(espera_promedio_min), 1)                         AS espera_prom_min
FROM vw_resumen_horario
GROUP BY hora, franja, es_hora_pico
ORDER BY hora;

-- ---------------------------------------------------------------------
-- 9. PRODUCTOS: los mas vendidos de cada categoria (ranking por categoria)
-- ---------------------------------------------------------------------
SELECT categoria_producto, producto, comercio, unidades, ventas_usd, posicion
FROM (
  SELECT t.*, RANK() OVER (PARTITION BY categoria_producto ORDER BY unidades DESC) AS posicion
  FROM vw_top_productos t
) r
WHERE posicion <= 3
ORDER BY categoria_producto, posicion;

-- ---------------------------------------------------------------------
-- 10. EFECTO DE LA DEMANDA EN VIAJES
--     Cuanto ingreso extra genera el multiplicador de demanda sobre la tarifa base.
-- ---------------------------------------------------------------------
SELECT categoria,
       count(*) FILTER (WHERE multiplicador_demanda > 1)          AS viajes_con_recargo,
       round(sum(monto_total - tarifa_base) FILTER (WHERE multiplicador_demanda > 1), 2) AS ingreso_extra,
       round(avg(multiplicador_demanda), 2)                       AS multiplicador_promedio
FROM vw_operaciones
WHERE tipo_servicio = 'VIAJE' AND es_exitoso AND moneda = 'USD'
GROUP BY categoria
ORDER BY ingreso_extra DESC NULLS LAST;

-- ---------------------------------------------------------------------
-- 11. DESEMPENO DE PROVEEDORES (conductores, comercios y repartidores)
-- ---------------------------------------------------------------------
SELECT tipo_proveedor, proveedor, operaciones, completadas, canceladas,
       valor_operaciones_usd, calificacion_promedio
FROM vw_desempeno_proveedor
ORDER BY tipo_proveedor, valor_operaciones_usd DESC;
