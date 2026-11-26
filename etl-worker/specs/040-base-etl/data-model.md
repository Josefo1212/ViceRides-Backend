# Modelo de datos — 040-base-etl

**Estado:** propuesto junto al plan; el DDL se versionará en
`db/migrations/001_dw_star.sql` pero **no se aplica** sin aprobación explícita y
sin que exista el DW. Las tablas de origen son de solo lectura.

## 1. Convenciones

- Esquema destino: `etl` (`DW_SCHEMA`). Todas las tablas usan `IF NOT EXISTS`.
- Llaves naturales y `ON CONFLICT` por llave natural en el loader futuro; no se
  usan llaves sustitutas nuevas en el DW.
- Dinero: `NUMERIC` en SQL y `Decimal` en Python; en JSONL se serializa como
  **cadena**. Nunca `float` (Art. 2.3).
- Timestamps: `TIMESTAMPTZ` en SQL; ISO 8601 UTC en JSONL.
- `email` se normaliza a minúsculas en el ETL; es la llave de cruce (Art. 2.2).
- Baja lógica: columnas `activo`, nunca `DELETE` (Art. 2.4).
- Los correos completos no se registran en logs, aunque sí viajan en los datos.

## 2. Tablas de destino (esquema en estrella)

### `etl.etl_checkpoint`

| Columna | Tipo | Regla |
|---|---|---|
| `source` | `varchar(20)` | PK(parte): `neon` / `atlas` |
| `entity` | `varchar(60)` | PK(parte): nombre lógico de la entidad |
| `watermark` | `timestamptz` | Última marca de agua procesada |
| `last_id` | `varchar(64)` | Última llave dentro de la misma marca |
| `rows` | `integer NOT NULL` | Filas del último lote |
| `updated_at` | `timestamptz NOT NULL` | Cuándo se avanzó |

En `dry-run` el equivalente es `.etl/checkpoints.json` con la misma forma.
El checkpoint solo avanza después de persistir el lote (AC-005).

### `etl.dim_persona`

| Columna | Tipo | Origen |
|---|---|---|
| `email` | `varchar(320) PK` | `persona.email` → `.strip().lower()` |
| `persona_id` | `uuid NOT NULL UNIQUE` | `persona.id` |
| `ciudad_id` | `integer NOT NULL` | `persona.ciudad_id` → `dim_geografia` |
| `nombres` | `varchar(80) NOT NULL` | `persona.nombres` |
| `apellidos` | `varchar(80) NOT NULL` | `persona.apellidos` |
| `updated_at` | `timestamptz NOT NULL` | `persona.updated_at` |

No se copian `cedula`, `telefono` ni `fecha_nacimiento`: no son necesarias para
el análisis y reducen PII en el DW.

### `etl.dim_geografia`

| Columna | Tipo | Origen |
|---|---|---|
| `zona_id` | `integer PK` | `zona.id` |
| `ciudad_id` | `integer NOT NULL` | `zona.ciudad_id` |
| `entidad_federal_id` | `integer NOT NULL` | `ciudad.entidad_federal_id` |
| `zona_nombre` | `varchar(80) NOT NULL` | `zona.nombre` |
| `ciudad_nombre` | `varchar(60) NOT NULL` | `ciudad.nombre` |
| `entidad_federal_nombre` | `varchar(60) NOT NULL` | `entidad_federal.nombre` |
| `activo` | `boolean NOT NULL` | `zona.activo` (migración `001_zona_campos.sql`) |
| `updated_at` | `timestamptz NOT NULL` | `zona.updated_at` |

`ciudad` y `entidad_federal` no tienen marca de agua: se leen completas y se
combinan con `zona` por llave; el lote de esta dimensión avanza con
`zona.updated_at`.

### `etl.dim_conductor`

| Columna | Tipo | Origen |
|---|---|---|
| `conductor_id` | `uuid PK` | `conductor.id` |
| `email` | `varchar(320) NOT NULL` → FK `dim_persona` | `persona.email` normalizado |
| `licencia` | `varchar(30) NOT NULL` | `conductor.licencia` |
| `disponible` | `boolean NOT NULL` | `conductor.disponible` |
| `activo` | `boolean NOT NULL` | `conductor.activo` |
| `calificacion_promedio` | `numeric(3,2) NOT NULL` | `conductor.calificacion_promedio` (`Decimal`) |
| `updated_at` | `timestamptz NOT NULL` | `conductor.updated_at` |

### `etl.dim_vehiculo`

| Columna | Tipo | Origen |
|---|---|---|
| `vehiculo_id` | `uuid PK` | `vehiculo.id` |
| `conductor_id` | `uuid NOT NULL` → FK `dim_conductor` | `vehiculo.conductor_id` |
| `placa` | `varchar(15) NOT NULL` | `vehiculo.placa` |
| `marca` | `varchar(40) NOT NULL` | `vehiculo.marca` |
| `modelo` | `varchar(50) NOT NULL` | `vehiculo.modelo` |
| `anio` | `smallint NOT NULL` | `vehiculo.anio` |
| `tipo_vehiculo` | `varchar(30) NOT NULL` | enum `tipo_vehiculo_enum` convertido a texto |
| `activo` | `boolean NOT NULL` | `vehiculo.activo` (migración `002_vehiculo_activo.sql`) |
| `updated_at` | `timestamptz NOT NULL` | `vehiculo.updated_at` |

### `etl.dim_estado`

| Columna | Tipo | Regla |
|---|---|---|
| `codigo` | `varchar(30) PK` | Valor homologado de la tabla siguiente |
| `tipo` | `varchar(10) NOT NULL` | `VIAJE` / `PAGO` |

No se almacena el valor operativo: `dim_estado` guarda solo el código
homologado (Art. 8.2).

| `tipo` | `codigo` |
|---|---|
| `VIAJE` | `SOLICITADO` |
| `VIAJE` | `EN_CURSO` |
| `VIAJE` | `COMPLETADO` |
| `VIAJE` | `CANCELADO` |
| `PAGO` | `PENDIENTE` |
| `PAGO` | `APROBADO` |
| `PAGO` | `RECHAZADO` |

### `etl.fact_viaje`

| Columna | Tipo | Origen / regla |
|---|---|---|
| `viaje_id` | `uuid PK` | `viaje.id` |
| `pasajero_email` | `varchar(320) NOT NULL` → FK `dim_persona` | `usuario.persona_id` ⋈ `persona.email` normalizado |
| `conductor_id` | `uuid NULL` → FK `dim_conductor` | `viaje.conductor_id` (NULL hasta asignar) |
| `origen_zona_id` | `integer NOT NULL` → FK `dim_geografia` | `viaje.origen_zona_id` |
| `destino_zona_id` | `integer NOT NULL` → FK `dim_geografia` | `viaje.destino_zona_id` |
| `estado_codigo` | `varchar(30) NOT NULL` → FK `dim_estado` | homologación de `viaje.estado` |
| `categoria_viaje` | `varchar(30) NOT NULL` | enum convertido a texto |
| `moneda` | `varchar(10) NOT NULL` | enum convertido a texto |
| `distancia_km` | `numeric(6,2) NOT NULL` | `Decimal` |
| `tarifa_base` | `numeric(10,2) NOT NULL` | `Decimal` |
| `multiplicador_demanda` | `numeric(4,2) NOT NULL` | `Decimal` |
| `monto_total` | `numeric(10,2) NOT NULL` | `Decimal` |
| `cancelado_por` | `varchar(20) NULL` | enum convertido a texto |
| `calificacion_viaje` | `smallint NULL` | `viaje.calificacion_viaje` |
| `fecha_solicitud` | `timestamptz NOT NULL` | `viaje.fecha_solicitud` |
| `fecha_asignacion` / `fecha_inicio` / `fecha_fin` / `fecha_cancelacion` | `timestamptz NULL` | columnas homónimas |
| `updated_at` | `timestamptz NOT NULL` | `viaje.updated_at` (marca de agua) |

### `etl.fact_pago`

| Columna | Tipo | Origen / regla |
|---|---|---|
| `pago_id` | `uuid PK` | `pago_viaje.id` |
| `viaje_id` | `uuid NOT NULL` → FK `fact_viaje` | `pago_viaje.viaje_id` |
| `estado_codigo` | `varchar(30) NOT NULL` → FK `dim_estado` | homologación de `estado_pago` |
| `metodo_pago` | `varchar(30) NOT NULL` | enum convertido a texto |
| `moneda` | `varchar(10) NOT NULL` | enum convertido a texto |
| `tasa_cambio` | `numeric(14,4) NULL` | `Decimal` |
| `referencia` | `varchar(60) NULL` | `pago_viaje.referencia` |
| `monto_pagado` | `numeric(10,2) NOT NULL` | `Decimal` |
| `fecha_pago` | `timestamptz NOT NULL` | `pago_viaje.fecha_pago` |
| `created_at` / `updated_at` | `timestamptz NOT NULL` | columnas homónimas; `updated_at` es la marca |

## 3. Orden de carga y dependencias

1. `etl_checkpoint` (solo en el loader real).
2. `dim_geografia` → `dim_persona` → `dim_conductor` → `dim_vehiculo` →
   `dim_estado`.
3. `fact_viaje` → `fact_pago`.

En `dry-run` las FK no se validan: cada entidad produce un JSONL con la forma
de su tabla destino. La validación de FK y de `ON CONFLICT` queda
`[DW-PENDIENTE]`.

## 4. Formato JSONL del `dry-run`

Un objeto por línea en `output/<entity>.jsonl`, con claves en el orden de la
tabla destino. Reglas:

- `Decimal` → cadena (`"125.50"`), jamás número decimal binario.
- `datetime` → ISO 8601 UTC (`"2026-11-25T12:00:00+00:00"`).
- `UUID` / `ObjectId` / enum → cadena.
- `None` → `null`.
- El archivo se escribe en temporal y se renombra solo si **todo** el lote se
  transformó sin errores; el checkpoint se actualiza después.

## 5. Fuentes no modeladas todavía

`db_delivery` no tiene colecciones de negocio en `040`. El conector Atlas ya
preparado tolera la ausencia y registra «sin cambios». Las colecciones de
`021+` deberán declarar `email` (cuando aplique), `createdAt`, `updatedAt`,
`estado` y `schemaVersion`, con montos `Decimal128`, y añadir su mapeo a este
documento en su propio plan (Art. 8.3).
