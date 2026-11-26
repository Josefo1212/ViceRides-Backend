# Plan — 040-base-etl

**Estado:** Plan en borrador tras la aprobación de la spec el 2026-11-25.
Compuerta de Plan abierta: **no se escribe `tasks.md` ni código de producción**
hasta la aprobación de este plan. Todavía no existe el Data Warehouse, por lo
que ninguna tarea conecta con él ni aplica el DDL propuesto.

## 1. Decisiones aprobadas que condicionan el diseño

| Decisión | Consecuencia en el plan |
|---|---|
| Q1 — Python 3.12 + `uv` + `pytest`/`ruff`/`mypy` | Proyecto autónomo, sin workspaces; `psycopg[binary]` y `pymongo` como únicos clientes de BD. |
| Q2 — Base + `dry-run` sin escribir en el DW | `dry-run` es el modo por defecto y usa dobles; el loader real no se implementa en `040` (`[DW-PENDIENTE]`). |
| Q3 — Neon OLTP + conector Atlas preparado | Se definen queries `SELECT` de Neon y un conector de `db_delivery` con doble en memoria; sin colecciones de negocio aún. |
| Q4 — Checkpoint JSON local + tabla propuesta | `checkpoint.py` persiste `.etl/checkpoints.json`; `001_dw_star.sql` propone `etl.etl_checkpoint` sin aplicarse. |
| Q5 — Homologación 1:1 en el ETL | `transform/states.py` es el único lugar que decide el valor canónico; un valor desconocido aborta la corrida. |

## 2. Arquitectura y estructura prevista

```
etl-worker/
├── pyproject.toml  uv.lock  .python-version  .gitignore  .env.example
├── README.md
├── db/migrations/
│   └── 001_dw_star.sql        # propuesto, NO aplicado (Art. 9.5)
├── src/etl_worker/
│   ├── __init__.py  __main__.py  cli.py  run.py
│   ├── config.py              # pydantic, fail-fast, sin imprimir secretos
│   ├── logging.py             # JSON con runId/entidad/watermark/rows
│   ├── checkpoint.py          # lectura/escritura atómica del JSON local
│   ├── queries.yaml           # catálogo description/params/sql (Art. 2.5)
│   ├── queries.py             # loader tipado validado al arrancar
│   ├── extract/
│   │   ├── base.py            # interfaz Source + Row tipado
│   │   ├── neon.py            # psycopg, solo SELECT parametrizados
│   │   └── atlas.py           # pymongo solo lectura / doble en memoria
│   ├── transform/
│   │   ├── states.py          # homologación 1:1 (Art. 8.2)
│   │   ├── persona.py         # email a minúsculas (Art. 2.2)
│   │   ├── geografia.py  flota.py  viajes.py  pagos.py
│   └── load/
│       ├── base.py            # interfaz Sink
│       └── dry_run.py         # JSONL por entidad en output/
└── test/
    ├── unit/                  # sin I/O; usan dobles
    └── integration/           # condicionales, omitidas sin DSNs de prueba
```

No hay `load/dw.py`, Docker, scheduler, HTTP, gRPC ni `bo/` en `040`: el ETL es
un proceso CLI y el loader real se diseña en la spec siguiente, cuando exista el
DW. La adaptación de la estructura del Art. 5.2 a Python es la misma excepción
documentada que usan `cache-service` y `gateway` (no ejecutan `actions`).

## 3. Diseño técnico

### 3.1 Configuración (`config.py`)

Validación con `pydantic` al arrancar; `ConfigError` nombra la variable ausente
pero **nunca** su valor.

| Variable | Default | Uso |
|---|---|---|
| `NODE_ENV` | obligatoria | `development` / `test` / `production` |
| `SERVICE_NAME` | `etl-worker` | etiqueta de logs |
| `OLTP_DSN` | opcional en `dry-run`, obligatoria en real | Neon OLTP (solo lectura) |
| `OLTP_DB` | obligatoria en real | base operativa |
| `ATLAS_URI` | opcional en `dry-run`, obligatoria en real | Atlas (solo lectura) |
| `ATLAS_DB` | `db_delivery` | base propia de `api-delivery` |
| `DW_DSN` | opcional | si aparece en `040`, aborta con «carga real no disponible»; nunca conecta |
| `DW_SCHEMA` | `etl` | esquema del DDL propuesto |
| `CHECKPOINT_PATH` | `.etl/checkpoints.json` | marcas de agua del `dry-run` |
| `BATCH_SIZE` | `500` | lote determinista |
| `LOG_LEVEL` | `info` | nivel de logs JSON |

`.env.example` incluye solo nombres y valores de ejemplo inocuos. En `dry-run`
**no hacen falta** `OLTP_DSN`, `ATLAS_URI` ni `DW_DSN`: no se abre ninguna
conexión (AC-003, AC-017).

### 3.2 Catálogo de queries y extractores

`queries.yaml` replica la forma del Art. 2.5 (`description`, `params`, `sql`)
y `queries.py` lo valida con `pydantic` al arrancar: si falta una entrada o el
`$n` más alto no coincide con `params`, el proceso falla antes de extraer. No se
concatena SQL; los filtros opcionales usan `($1::tipo IS NULL OR ...)` y el
orden es fijo por entidad.

| Entidad | Fuente | Marca de agua | Orden / llave |
|---|---|---|---|
| `entidad_federal` | `entidad_federal` | sin columna: snapshot completo | `id` |
| `ciudad` | `ciudad` + `entidad_federal` | sin columna: snapshot completo | `id` |
| `persona` | `persona` | `updated_at` | `(updated_at, id)` |
| `zona` | `zona` (columna de la migración `001_zona_campos.sql`) | `updated_at` | `(updated_at, id)` |
| `conductor` | `conductor` ⋈ `persona` para `email` | `updated_at` | `(updated_at, id)` |
| `vehiculo` | `vehiculo` | `updated_at` | `(updated_at, id)` |
| `viaje` | `viaje` ⋈ `usuario` ⋈ `persona` para `email` | `updated_at` | `(updated_at, id)` |
| `pago_viaje` | `pago_viaje` | `updated_at` | `(updated_at, id)` |
| `db_delivery` | conector Atlas preparado, sin colecciones en `040` | `updatedAt` | `(updatedAt, _id)` |

La condición incremental es de **tupla**,
`(updated_at, id) > ($1::timestamptz, $2::<tipo>)`, para no perder filas que
comparten marca. Es compatible con la comparación estricta y el orden estable
de FR-006/AC-004. Los catálogos sin `updated_at` se releen completos y se
upsertan por llave natural: son inmutables y pequeños, así que no hay historia
que releer (excepción justificada en el *Constitution Check*, Art. 8.1).

`atlas.py` usa `find(..., sort=[("updatedAt", 1), ("_id", 1)])` sobre una base
abierta en solo lectura; si la colección no existe, registra «sin cambios» y
continúa. En pruebas se inyecta un doble en memoria con documentos que traen
`email`, `createdAt`, `updatedAt`, `estado` y `schemaVersion` (Art. 2.3).

### 3.3 Transformación

- `states.py`: tabla 1:1 de la spec; valores desconocidos lanzan
  `EstadoNoHomologadoError` con el valor **sin PII**. Los estados operativos
  (`estado_viaje_enum`, `estado_pago_enum`) no se modifican (Art. 8.2).
- `persona.py`: normaliza `email` a minúsculas con `.strip().lower()`; es la PK
  de `dim_persona` y la llave de cruce (Art. 2.2). Los logs nunca muestran el
  correo completo.
- `geografia.py` / `flota.py`: conservan `activo` como atributo de dimensión;
  **no hay `DELETE`** (Art. 2.4).
- `viajes.py` / `pagos.py`: montos como `Decimal` desde el inicio; la
  serialización JSONL los convierte a **cadena**, nunca a `float` (Art. 2.3).

### 3.4 Checkpoint y `dry-run`

`checkpoint.py` guarda por `(source, entity)`:

```json
{ "watermark": "2026-11-25T12:00:00+00:00", "lastId": "...", "rows": 12,
  "updatedAt": "2026-11-25T12:00:03+00:00" }
```

Secuencia por entidad: leer checkpoint → extraer lote → transformar **todo** →
si hay cualquier error, no escribir ni avanzar → escribir `output/<entity>.jsonl`
de forma atómica (temporal + `rename`) → actualizar el JSON de checkpoint de
forma atómica. Así un reintento no duplica filas ni salta marca (AC-005).

`dry_run.py` implementa `Sink` y **no importa** `psycopg` para escritura: no
abre DW, Neon ni Atlas cuando se usan los dobles. `run.py` orquesta entidades en
orden de dimensión → hecho; `cli.py` expone `python -m etl_worker --dry-run`
(default) y `--entity <nombre>` opcional. Si `DW_DSN` está definida en `040`,
el CLI termina con un mensaje explícito de «carga real no disponible sin DW»;
nunca intenta conexión.

### 3.5 DDL propuesto (no aplicado)

`db/migrations/001_dw_star.sql` crea `etl.etl_checkpoint` y el esquema en
estrella descrito en `data-model.md`: `CREATE SCHEMA IF NOT EXISTS`,
`CREATE TABLE IF NOT EXISTS` y `ON CONFLICT` en el loader futuro. Es solo hacia
adelante, idempotente y **no se ejecuta**; no toca `db/init.sql`,
`db/schema.dbml` ni las migraciones de los servicios operativos. La aprobación
de la spec autoriza *redactarlo*, no *aplicarlo* (Art. 9.5).

### 3.6 Operación y verificación

- Logs JSON por línea: `runId`, `entity`, `watermark`, `rows`, `mode`; sin
  DSNs, URIs, contraseñas ni correos completos (AC-014).
- `SIGINT`/`SIGTERM` cierran cualquier conexión abierta y salen con código 0
  (AC-015). En `dry-run` no hay conexiones que cerrar.
- Comandos: `uv sync`, `uv run ruff check .`, `uv run mypy --strict src`,
  `uv run pytest -q`. Las pruebas de integración usan `OLTP_TEST_DSN` /
  `ATLAS_TEST_URI`; si faltan, `pytest -rs` las reporta como omitidas y
  **ninguna AC `[DW-PENDIENTE]` se marca como superada** (AC-016).
- AC-012 y AC-013 quedan abiertas hasta que exista el DW y se apruebe su
  carga; AC-011 se verifica solo estáticamente (lectura del SQL, sin `psql`).

## 4. Constitution Check

| Artículo | Cumplimiento |
|---|---|
| I.1 / I.3 / I.5 | `etl-worker` es el componente autorizado para el DW; solo lee OLTP y Atlas. Proyecto Python autónomo, sin workspaces ni dependencias locales compartidas. No modifica otros servicios. |
| I.2 | No expone HTTP ni gRPC; no hay comunicación servicio↔servicio. ✔ |
| I.4 | Sin cachés ni estado compartido: el checkpoint es un archivo local del `dry-run`; el real vivirá en el DW. ✔ |
| II.1 / II.3 / II.4 / II.5 | SQL parametrizado sin ORM, montos `Decimal`, sin borrado físico, catálogo `queries.yaml` con loader validado. Adaptación de `loader.ts` a Python, justificada por el stack Q1. ✔ |
| II.2 | `email` en minúsculas como PK de `dim_persona` y llave de cruce. ✔ |
| III.1 / III.5 / III.6 | Ninguna credencial en el repo; config validada al arrancar; credenciales de solo lectura para fuentes. No hay frontend ni RPC, así que no hay validación de frontera HTTP/gRPC. ✔ |
| III.2 / III.3 / III.4 / III.7 | Sin JWT, RBAC, rate limit ni escrituras a `cache-service`: el ETL no atiende peticiones ni ejecuta `actions` (Art. 1.3). No aplicable. |
| IV | No se crea ni modifica ningún `.proto`; no hay contratos nuevos. ✔ |
| V.1 / V.5 | `mypy --strict` + `ruff` sustituyen a `tsc strict`/lint del stack TS; todo pasa sin advertencias antes de fusionar. ✔ |
| V.2 / V.3 / V.4 | Estructura adaptada a Python (sin BO ni `actions`, igual que la excepción de `cache-service`/`gateway`); errores tipados (`ConfigError`, `EstadoNoHomologadoError`, `CheckpointError`). ✔ |
| VI.1 / VI.2 | Cada AC tiene prueba unitaria trazable en el nombre; las de lógica no hacen I/O. ✔ |
| VI.3 / VI.5 | Ninguna prueba ni migración apunta a producción, al DW ni a Atlas de producción; las integraciones son condicionales. La validación de todas las queries contra BD real queda condicionada a `OLTP_TEST_DSN` y no marca AC superadas si se omite. ✔ |
| VI.4 | Sin contratos gRPC propios en `040`; no aplicable. |
| VII.1 | **Excepción documentada:** sin Docker ni despliegue en esta spec, igual que en las specs base previas; el proceso se ejecuta con `uv` y se contenedorizará cuando exista el DW. |
| VII.2 | No hay servicio HTTP, así que no hay `/healthz` ni `/readyz`; el equivalente es el fallo de arranque y los logs de corrida. ✔ |
| VII.3 / VII.4 / VII.5 | Logs JSON sin PII/secretos, timeouts en las conexiones reales, reintentos solo sobre operaciones idempotentes y apagado ordenado. ✔ |
| VIII.1 | Marca de agua por `updated_at`/`updatedAt` con orden estable; excepción justificada para los dos catálogos sin columna de marca (snapshot completo inmutable). ✔ |
| VIII.2 | Homologación 1:1 en `transform/states.py`, nunca en las apps; tabla incluida en la spec. ✔ |
| VIII.3 | *Impacto en DW* (sección 5): esta spec no cambia esquemas operativos, solo propone el esquema del DW. ✔ |
| IX.1 / IX.2 / IX.3 / IX.4 | Spec aprobada; este plan incluye el check; `tasks.md` referenciará FR/AC y cada commit su tarea; sin ambigüedades abiertas. ✔ |
| IX.5 | El DDL propuesto se escribe pero **no se aplica**; no se tocan `.env`, credenciales, migraciones aplicadas ni contratos ajenos. ✔ |
| IX.6 | El orden de la lista no incluye `etl-worker`; el responsable autorizó explícitamente avanzar Fase 5 el 2026-11-25, sin iniciar servicios operativos nuevos ni modificar los existentes. ✔ |
| X | Sin enmiendas a la constitución. ✔ |

## 5. Impacto en DW

- Esquemas operativos afectados: **ninguno**. No se ejecuta DDL en Neon ni en
  Atlas; `db/init.sql`, `db/schema.dbml` y las migraciones de `auth-service`,
  `api-viajes` y `api-delivery` quedan intactos.
- Esquema del DW propuesto (no aplicado): `etl.etl_checkpoint` +
  `dim_persona`, `dim_geografia`, `dim_conductor`, `dim_vehiculo`,
  `dim_estado`, `fact_viaje`, `fact_pago`. Detalles y mapeos en
  `data-model.md`.
- Estados: los enum operativos no cambian; `dim_estado` guarda los códigos
  homologados 1:1. Si una spec futura añade un estado operativo, su plan DEBE
  actualizar esta tabla y la sección *Impacto en DW*.
- Nuevas fuentes previstas: colecciones de `db_delivery` en `021+`. El conector
  ya preparado no altera el esquema operativo; cada nueva colección deberá
  declarar su marca `updatedAt` en su propio plan.
- Carga real, FK en el DW y duplicados: `[DW-PENDIENTE]`. No se declaran
  superados hasta que exista el cluster y se apruebe su aplicación.

## 6. Descomposición prevista (sujeta a la compuerta de Tasks)

1. Andamiaje Python y verificación vacía (T-001).
2. Configuración, `.env.example` y errores tipados (T-002).
3. Catálogo `queries.yaml` + loader + extractor Neon (T-003).
4. Conector Atlas con doble en memoria (T-004).
5. Checkpoint atómico y reintento (T-005).
6. Homologación de estados y normalización de `email` (T-006).
7. Dimensiones (T-007) y hechos (T-008).
8. Sink `dry-run` y orquestación CLI (T-009).
9. Logs, señales y arranque fail-fast (T-010).
10. DDL propuesto del DW, solo validación estática (T-011).
11. Documentación y DoD con AC `[DW-PENDIENTE]` (T-012).

Cada tarea seguirá **prueba roja → implementación → verificación → commit**, con
un commit por tarea y trazabilidad FR/AC en el mensaje, según Art. 6.1 y 9.3.
