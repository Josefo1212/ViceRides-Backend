# Mapeo origen → Data Warehouse (especificación del ETL)

Basado en los esquemas reales: **Neon** (`persona`, `conductor`, `vehiculo`, `viaje`, `pago_viaje`, `zona`, `ciudad`, `entidad_federal`) y **MongoDB** (`pedidos`, `comercios`, `repartidores`).

## 1. Estrategia de carga

| Aspecto | Decisión |
|---|---|
| Frecuencia | Una corrida por lote (cron del `etl-worker`); cada corrida abre una fila en `etl_lote` |
| Incremental | Postgres por `updated_at`, Mongo por `updated_at`, contra `etl_marca_agua` (`ultima_marca`, `ultimo_id`), **menos un solape de 2 días**. El cursor compuesto desempata filas con la misma marca; si un BO olvidara actualizar `updated_at`, el solape lo recupera |
| Idempotencia | `fact_operaciones`: `INSERT ... ON CONFLICT (tipo_servicio, id_origen) DO UPDATE`. `tipo_servicio` es una dimensión degenerada estable; `servicio_key` puede cambiar de categoría. `fact_items_pedido`: se borran y reinsertan las líneas del pedido en la misma transacción |
| Orden | 1) `dim_usuario` → 2) `dim_proveedor` (SCD2) → 3) `dim_ubicacion`, `dim_servicio`, `dim_metodo_pago`, `dim_producto` (altas nuevas) → 4) `fact_operaciones` → 5) `fact_items_pedido` → 6) marca de agua y cierre del lote |
| Dimensión faltante | Llave `0` ("no aplica") y aviso en `etl_lote.mensaje`. Un email desconocido crea un usuario **inferido** (`es_inferido = true`) |
| Esquemas de Postgres | Los nombres de schema (`auth`, `viajes`) van en la configuración del ETL; las consultas no los fijan |

## 2. Normalizaciones obligatorias

- **Zona horaria:** todo `timestamptz` se convierte a `America/Caracas` **antes** de sacar la fecha y la hora.
- **Ubicación:** `clave_norm = entidad|ciudad|zona` en minúsculas, sin acentos y sin espacios sobrantes. Es lo que une `Bella Vista` de Neon con `bella vista ` de Mongo.
- **Dinero de Mongo:** `Decimal128` se lee como `Decimal`, nunca como `float`.
- **Email:** siempre en minúsculas; es la llave de `dim_usuario`.
- **Rango de edad:** de `persona.fecha_nacimiento` en `18-24`, `25-34`, `35-44`, `45-54`, `55+`; si es nulo, `DESCONOCIDO`.

## 3. Dimensiones

### `dim_usuario` (SCD tipo 1)

| Campo DW | Origen |
|---|---|
| `email` | `persona.email` |
| `nombres`, `apellidos`, `nombre_completo` | `persona.nombres`, `persona.apellidos` |
| `rango_edad` | `persona.fecha_nacimiento` |
| `entidad_federal`, `ciudad` | `entidad_federal.nombre`, `ciudad.nombre` vía `persona.ciudad_id` |
| `fecha_registro` | `persona.created_at` (fecha local) |

No se cargan `cedula`, `telefono` ni nada de `usuario` (credenciales).

### `dim_proveedor` (SCD tipo 2)

| `tipo_proveedor` | `id_origen` | Atributos rastreados | Fuente |
|---|---|---|---|
| `CONDUCTOR` | `conductor.id` | nombre y email de `persona`, ciudad, `vehiculo.tipo_vehiculo`, `marca`, `modelo`, `anio`, `conductor.activo` y `vehiculo.activo` → `activo` | Neon |
| `COMERCIO` | `comercios._id` (hex) | `nombre`, `categoria` → `rubro`, `entidad_federal`, `ciudad`, `activo` | Mongo |
| `REPARTIDOR` | `repartidores.email` | nombre y ciudad desde `persona` por email; vehículo desde `vehiculo` vía `conductor_id` o la persona; `activo` derivado de la persona/conductor | Mongo + Neon |

`activo` es la baja lógica de la fuente (Art. 2.4) y entra en `hash_atributos`: una baja cierra la versión vigente y abre una nueva con `activo = false`. No se rastrean datos volátiles: `calificacion_promedio`, `disponible`, `estado_repartidor`, `pedido_actual_id`, `ultima_ubicacion`.
**SCD2:** si cambia `hash_atributos`, se cierra la versión (`fecha_hasta` = día anterior) y se abre otra. El cambio queda fechado cuando el ETL lo detecta. Al cargar un hecho se elige la versión cuya vigencia contiene la fecha de solicitud. `es_actual` significa "versión vigente del DW", no "entidad activa en la fuente".

### Resto de dimensiones

| Dimensión | Origen |
|---|---|
| `dim_ubicacion` | Neon: `zona` → `ciudad` → `entidad_federal`, con `activo = zona.activo`. Mongo: `entidad_federal`, `ciudad` y `zona_origen`/`zona_destino` del pedido; si no hay `zona` de Neon equivalente, `activo = true` |
| `dim_servicio` | Viajes: `viaje.categoria_viaje`. Delivery: `comercios.categoria` (conjunto abierto; el ETL da de alta las nuevas, con `SIN CATEGORIA` de respaldo) |
| `dim_metodo_pago` | `pago_viaje.metodo_pago` y `pedidos.pago_embebido.metodo_pago`. `EFECTIVO` → `EFECTIVO`; el resto → `DIGITAL` |
| `dim_producto` | `pedidos.items_embebidos`: (`comercio_id`, `sku`), `nombre`, `categoria` |

## 4. `fact_operaciones`

| Campo DW | Viajes (Neon) | Delivery (Mongo `pedidos`) |
|---|---|---|
| `servicio_key` | (`VIAJE`, `categoria_viaje`) | (`DELIVERY`, `comercios.categoria` vía `comercio_id`) |
| `tipo_servicio` | `VIAJE` | `DELIVERY` (fijo; es la llave de idempotencia junto con `id_origen`) |
| `id_origen` | `viaje.id` | `pedidos._id` (hex, inmutable) |
| `fecha_solicitud_key`, `hora_solicitud_key` | `fecha_solicitud` | `fechas_embebidas.fecha_solicitud`; en documentos heredados sin backfill, `created_at` |
| `fecha_cierre_key` | `COALESCE(fecha_fin, fecha_cancelacion)` | `COMPLETADO`: `fechas_embebidas.fecha_entrega`. `CANCELADO`: `fechas_embebidas.fecha_cancelacion`; en documentos heredados, `updated_at` como último recurso. Abierto: `0` |
| `usuario_key` | `pasajero_usuario_id` → `usuario.persona_id` → `persona.email` | `usuario_email` |
| `proveedor_key` | conductor (versión vigente); `0` si aún no hay | comercio (`comercio_id`, versión vigente) |
| `repartidor_key` | `0` | `repartidor_email` (versión vigente); `0` si es nulo |
| `ubicacion_origen_key` | `origen_zona_id` | (`entidad_federal`, `ciudad`, `zona_origen`) |
| `ubicacion_destino_key` | `destino_zona_id` | (`entidad_federal`, `ciudad`, `zona_destino`) |
| `metodo_pago_key` | método del pago `APROBADO`; si no hay, el del último intento; si no hay pagos, `0` | `pago_embebido.metodo_pago` |
| `estado_key` | (`VIAJE`, `estado`) | (`DELIVERY`, `estado_pedido`) |
| `cancelado_por` | `PASAJERO` → `CLIENTE`; `CONDUCTOR` → `TRANSPORTISTA`; `SISTEMA` | `PASAJERO` → `CLIENTE`; `CONDUCTOR` → `TRANSPORTISTA`; `COMERCIO`; `SISTEMA` |
| `estado_pago` | de `pago_viaje`: algún `APROBADO` → `APROBADO`; si no, algún `PENDIENTE` → `PENDIENTE`; si no, `RECHAZADO`; sin pagos → `NULL` | `pago_embebido.estado_pago` |
| `moneda` | `viaje.moneda` | `USD` (los montos de Mongo son `*_usd`) |
| `monto_total` | `viaje.monto_total` | `montos_embebidos.monto_total_usd` |
| `tasa_cambio` | `tasa_cambio` del pago seleccionado | `pago_embebido.tasa_cambio` |
| `monto_usd` | USD o USDT: `monto_total`. VES: `monto_total / tasa_cambio`; sin tasa: `NULL` | igual a `monto_total` |
| `tarifa_base` | `viaje.tarifa_base` | — |
| `subtotal_items`, `costo_envio`, `descuento` | — | `subtotal_items_usd`, `tarifa_envio_usd`, `descuento_usd` |
| `distancia_km` | `viaje.distancia_km` | `pedidos.distancia_km` |
| `multiplicador_demanda` | `viaje.multiplicador_demanda` | — |
| `num_items` | — | suma de `items_embebidos[].cantidad` |
| `tiempo_asignacion_seg` | `fecha_asignacion − fecha_solicitud` | `fecha_asignacion − fecha_solicitud` |
| `tiempo_espera_seg` | `fecha_inicio − fecha_solicitud` | `fecha_recogida − fecha_solicitud` |
| `duracion_seg` | `fecha_fin − fecha_inicio` | `fecha_entrega − fecha_recogida` |
| `calificacion` | `viaje.calificacion_viaje` | `calificaciones_embebidas.calificacion_pedido` |
| `calificacion_repartidor` | — | `calificaciones_embebidas.calificacion_repartidor` |
| `intentos_pago` | cantidad de filas de `pago_viaje` | `1` si existe `pago_embebido`, si no `0` |

## 5. `fact_items_pedido` (solo Delivery)

Una fila por elemento de `items_embebidos`: `linea` = posición en el arreglo; `producto_key` por (`comercio_id`, `sku`); `cantidad`, `precio_unitario_usd`, `subtotal_usd`; `proveedor_key`, `fecha_solicitud_key` y `usuario_key` se copian de la operación.

## 6. Estados homologados

| Origen | Viaje y pedido (mismos valores) | Estado homologado |
|---|---|---|
| `SOLICITADO` | ✔ | `PENDIENTE` |
| `EN_CURSO` | ✔ | `EN_PROCESO` |
| `COMPLETADO` | ✔ | `COMPLETADA` (exitosa) |
| `CANCELADO` | ✔ | `CANCELADA` |

El ETL homologa desde los valores **guardados en las fuentes** (`db/init.sql`
y `estado_pedido` de Mongo), que son `SOLICITADO/EN_CURSO/COMPLETADO/CANCELADO`
y `PENDIENTE/APROBADO/RECHAZADO`. Las proyecciones HTTP en inglés de las specs
(`REQUESTED`, `PENDING`, etc., y el helper `ESTADO_PAGO_DW` de `api-viajes`) no
se cargan: no son valores persistidos. Tampoco se reutiliza `cancelado_por_enum`
de la fuente: `PASAJERO→CLIENTE` y `CONDUCTOR→TRANSPORTISTA` se traducen aquí.

## 7. Validaciones de calidad (el ETL las cuenta y las anota en `etl_lote.mensaje`)

- Pedido: `monto_total_usd = subtotal_items_usd + tarifa_envio_usd − descuento_usd`, y `subtotal_items_usd = Σ items.subtotal_usd`.
- Emails de pedidos o repartidores que no existen en `persona` (se crean como inferidos).
- Zonas de Mongo sin equivalente en `viajes.zona` (indica nombres distintos entre los equipos).
- Viajes en VES sin `tasa_cambio` (`monto_usd` queda nulo).
- Pedidos `EN_CURSO` o `COMPLETADO` sin `repartidor_email`.

## 8. Lo que NO se carga

| Origen | Motivo |
|---|---|
| `auditoria`, `refresh_token`, RBAC, `usuario` | Seguridad; el DW es analítica de negocio |
| `conductor.calificacion_promedio`, `suma_*`, `total_*` | Cachés derivadas; la calificación sale de cada viaje |
| `comercios.menu_embebido`, `calificacion_promedio` | Precios y notas vigentes; el histórico real está en los ítems vendidos |
| `direcciones_entrega`, `schema_meta` | Datos operativos sin valor analítico |

## 9. Ajustes sugeridos a los equipos

1. **Mongo:** el backfill de importes `Decimal128` y de
   `fechas_embebidas.fecha_solicitud` ya está aplicado en `ViceGo`. El usuario
   de desarrollo no tiene permiso `collMod`, así que se decidió conservar el
   validador actual (admite los campos nuevos como opcionales); el
   endurecimiento de `properties` queda para un rol con ese permiso.
2. **Mongo:** que `zona_origen`, `zona_destino` y `ciudad` usen los mismos nombres que `viajes.zona` y `ciudad`; si no, se duplican ubicaciones.
3. **Mongo:** `comercios.categoria` es un conjunto abierto; si se cierra en una lista, mejor para `dim_servicio`.
4. **Ambos:** actualizar `updated_at` en **toda** modificación (es la marca de agua del ETL).

## 10. Ejecución de la carga

`etl-worker` mantiene `--dry-run` como modo por defecto. La carga real es
opt-in con `--load`, exige `OLTP_DSN`, `ATLAS_URI` y `DW_DSN` (o `DATABASE_URL`
como alias) y se bloquea con `NODE_ENV=production`. Todas las escrituras van en
una sola transacción; `etl_lote` y `etl_marca_agua` se confirman con los hechos.

El ETL lee `updated_at` de Postgres y `updated_at` de Mongo (convención
snake_case real de las colecciones); el catálogo `$n` se traduce a `%s` para
`psycopg`. No se ejecutó DML en el DW de Neon: la validación SQL se hizo contra
un clúster local efímero con dos corridas consecutivas y sin duplicados.
