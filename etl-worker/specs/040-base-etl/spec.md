# 040 — Base del ETL hacia el Data Warehouse

**Estado:** borrador para la compuerta de spec (2026-11-25). **Pendiente de
aprobación del responsable**; sin `plan.md`, `tasks.md` ni código de producción.
Las decisiones Q1…Q5 ya fueron resueltas por el responsable el 2026-11-25 y se
reflejan aquí.

## Contexto y objetivo

La fase 5 del sistema incorpora `etl-worker`, el único componente autorizado para
escribir en el Data Warehouse (Art. I, `constitucion.md`). Lee **solo lectura** de
Neon (OLTP, propiedad de `auth-service`/`api-viajes`) y de MongoDB Atlas
`db_delivery` (propiedad de `api-delivery`), y escribe en un **Neon DW con
esquema en estrella**. Hoy **no existe** ese DW, por lo que esta spec se diseña
para avanzar sin conexión ni escritura real: extractores, transformación,
homologación de estados, checkpoints y DDL propuesto, con una salida `dry-run` a
archivo. Los criterios que exigen DW real se marcan `[DW-PENDIENTE]` y **no se
dan por superados**.

El objetivo es dejar el proyecto y sus pruebas listos para que, en cuanto exista
el cluster del DW, solo haya que apuntar la cadena de conexión y ejecutar la
carga; sin tocar los servicios operativos ni sus contratos.

## Decisiones aprobadas (Q1…Q5)

- **Q1 — Stack:** Python **3.12**, `uv`, `pytest`, `ruff`, `mypy`; `psycopg` para
  Neon y `pymongo` para Atlas. Proyecto autónomo (sin workspaces compartidos).
- **Q2 — Alcance:** base + `dry-run` sin escribir en el DW. El DDL del DW se
  propone como SQL versionado, pero **no se aplica**. La carga real queda
  `[DW-PENDIENTE]`.
- **Q3 — Fuentes:** Neon OLTP (geografía, identidad de solo lectura, flota,
  viajes, pagos) y un conector de `db_delivery` preparado y probado con dobles;
  las colecciones de negocio de delivery llegan en `021+` y hoy no existen.
- **Q4 — Checkpoints:** archivo JSON local para `dry-run` y tabla
  `etl.etl_checkpoint` en el DW para la ejecución real (DDL propuesto, no
  aplicado). Clave `(source, entity)`.
- **Q5 — Homologación (Art. 8.2):** mapeo **1:1** de estados, decidido en el ETL:
  viaje `SOLICITADO|EN_CURSO|COMPLETADO|CANCELADO` y pago
  `PENDIENTE|APROBADO|RECHAZADO` conservan su valor canónico.

## Historias de usuario

- **HU-001** — Como responsable de datos, quiero extraer entidades operativas por
  `updated_at`/`updatedAt` para no releer toda la historia en cada corrida
  (Art. 8.1).
- **HU-002** — Como analista, quiero un esquema en estrella con `email` como llave
  natural de persona (Art. 2.2) y sin estados de negocio dentro de las
  aplicaciones (Art. 8.2).
- **HU-003** — Como responsable de seguridad, quiero que el ETL **nunca** escriba
  en OLTP ni en Atlas y que jamás apunte a producción ni al DW en pruebas
  (ADR-0001, Art. 6.3).
- **HU-004** — Como operador, quiero un `dry-run` que produzca filas transformadas
  y un checkpoint sin necesitar el DW todavía.
- **HU-005** — Como responsable de plataforma, quiero reintentos idempotentes: una
  corrida repetida con el mismo checkpoint no duplique filas.
- **HU-006** — Como desarrollador, quiero que el DDL del DW sea explícito y
  versionado, aunque no se aplique en esta spec.

## Requisitos funcionales

- **FR-001**: `etl-worker/` DEBE ser un proyecto Python 3.12 autónomo con
  `pyproject.toml`, `uv.lock`, configuración de `pytest` en `pyproject.toml`,
  `ruff` y `mypy` en `strict`. Sin workspaces ni dependencias locales
  compartidas (Art. 1.5).
- **FR-002**: La configuración DEBE validarse al arrancar con `pydantic` o
  equivalente tipado, nombrando la variable faltante **sin imprimir su valor**.
  Variables: `NODE_ENV`, `SERVICE_NAME=etl-worker`, `OLTP_DSN`, `OLTP_DB`,
  `ATLAS_URI`, `ATLAS_DB=db_delivery`, `DW_DSN`, `DW_SCHEMA=etl`,
  `CHECKPOINT_PATH`, `BATCH_SIZE`, `LOG_LEVEL`. En `dry-run` **no** se exigen
  `OLTP_DSN`, `ATLAS_URI` ni `DW_DSN` (no hay conexiones); en modo real son
  obligatorios y su ausencia aborta el arranque nombrando la variable.
- **FR-003**: El conector Neon DEBE exponer solo `SELECT` parametrizados sobre
  las tablas operativas. **NO** existe ninguna sentencia `INSERT`/`UPDATE`/
  `DELETE`/DDL contra OLTP (Art. 1.3, 2.1).
- **FR-004**: El conector Atlas DEBE abrir `db_delivery` en modo solo lectura y
  tolerar que las colecciones de negocio (`021+`) aún no existan; las pruebas
  usan un doble en memoria con `updatedAt`.
- **FR-005**: El `dry-run` DEBE ser la ejecución por defecto cuando `DW_DSN` no
  está definida: usa dobles/fixtures en memoria para las fuentes, escribe las
  filas transformadas en `output/` (JSONL por entidad) y actualiza el checkpoint
  local, **sin conectar al DW, a Neon ni a Atlas**.
- **FR-006**: La extracción incremental DEBE usar `updated_at` (Neon) o
  `updatedAt` (Atlas) como marca de agua, con comparación estricta (`>`) y orden
  estable por `(watermark, id)` para lotes deterministas (Art. 8.1).
- **FR-007**: El checkpoint DEBE guardarse por `(source, entity)` con
  `{ watermark, lastId, rows, updatedAt }`. Un lote solo avanza la marca tras
  transformar y persistir correctamente; un fallo deja el checkpoint anterior.
- **FR-008**: Las dimensiones propuestas son `dim_persona` (PK `email` en
  minúsculas, Art. 2.2), `dim_geografia` (zona/ciudad/entidad_federal),
  `dim_conductor`, `dim_vehiculo` y `dim_estado` (código homologado). Los hechos
  son `fact_viaje` y `fact_pago`, con `viaje_id`/`pago_id` como llave natural y
  FK a las dimensiones. Ninguna dimensión usa borrado físico (Art. 2.4).
- **FR-009**: La homologación DEBE aplicarse en el ETL, nunca en los servicios
  operativos, según la tabla de «Estados y mapeo al DW» (Art. 8.2). Un estado
  operativo no contemplado DEBE fallar la corrida con error explícito, no
  inventar un valor.
- **FR-010**: Los montos DEBEN viajar como `Decimal` (equivalente de
  `Decimal128`) y serializarse como cadena en JSONL; **nunca** como `float`
  (Art. 2.3).
- **FR-011**: `email` DEBE normalizarse a minúsculas al transformar; ningún
  servicio operativo modifica esa llave (Art. 2.2).
- **FR-012**: El DDL del DW DEBE versionarse en `etl-worker/db/migrations/`
  (empezando por `001_dw_star.sql`) con `etl.etl_checkpoint` y las tablas de
  FR-008. Es solo hacia adelante e idempotente; **no se ejecuta en esta spec**
  (Art. 2.1). No se toca `db/init.sql` ni `db/schema.dbml` del OLTP.
- **FR-013**: El loader real (fuera del `dry-run`) DEBE escribir en el DW en una
  transacción por entidad y usar `INSERT ... ON CONFLICT` por llave natural, de
  modo que repetir una corrida no duplique filas. Queda `[DW-PENDIENTE]`.
- **FR-014**: Los logs DEBEN ser JSON con `runId`, entidad, watermark y
  `rows`; **NUNCA** incluyen DSNs, URIs, contraseñas ni correos completos
  (Art. 7.3).
- **FR-015**: `SIGINT`/`SIGTERM` DEBEN cerrar las conexiones abiertas y terminar
  con código 0 (Art. 7.5).
- **FR-016**: DEBE existir `README.md` y `.env.example` con el modo `dry-run`, la
  lista de fuentes y la nota de que el DW y la carga real están
  `[DW-PENDIENTE]`.
- **FR-017**: Ninguna prueba ni corrida de esta spec DEBE apuntar a producción,
  al DW ni a Atlas de producción (Art. 6.3, ADR-0001).

## Requisitos no funcionales

- **NFR-001**: `mypy --strict` y `ruff check` sin errores; `pytest` en verde.
- **NFR-002**: Sin ORM, sin generación de código y sin framework web: el ETL es
  un proceso CLI, no un servicio HTTP ni gRPC.
- **NFR-003**: Las dependencias nuevas se limitan a `psycopg[binary]`, `pymongo`,
  `pydantic`, `orjson` y las de desarrollo ya listadas en Q1.
- **NFR-004**: Los extractores, transformadores y sink están desacoplados por
  interfaces; las pruebas unitarias usan dobles sin I/O (Art. 6.2).
- **NFR-005**: Las pruebas de integración con Neon/Atlas son condicionales: si
  falta `OLTP_TEST_DSN`/`ATLAS_TEST_URI` se omiten con aviso y **no** marcan AC
  como superadas (equivalente a Q3 de `020`).
- **NFR-006**: Sin Docker, sin scheduler y sin despliegue en esta spec
  (excepción documentada, igual que en specs previas).

## Actions involucradas

**Ninguna.** `etl-worker` no expone `POST /execute`, no consume `cache-service`,
no registra `actions` y no escribe el catálogo RBAC de `auth-service` (Art. 1.3).
No hay `.proto` nuevos ni cambios en los contratos de los servicios operativos.

## Criterios de aceptación

- **AC-001**: Given el proyecto clonado, When se ejecutan `uv sync`,
  `ruff check`, `mypy --strict` y `pytest`, Then todo pasa sin advertencias.
- **AC-002**: Given una configuración incompleta, When arranca el CLI, Then
  nombra la variable faltante sin imprimir su valor.
- **AC-003**: Given un `DW_DSN` ausente, When se ejecuta una corrida, Then corre
  en `dry-run` con dobles, escribe JSONL en `output/` y **no** abre conexión al
  DW, a Neon ni a Atlas.
- **AC-004**: Given filas con `updated_at`, When se ejecuta una segunda corrida
  con el mismo checkpoint, Then solo se extraen filas con marca estrictamente
  mayor y el orden es estable por `(watermark, id)` (Art. 8.1).
- **AC-005**: Given un lote que falla en la transformación, When se reintenta,
  Then el checkpoint sigue en la marca anterior y no se duplica ninguna fila.
- **AC-006**: Given un `email` con mayúsculas, When se transforma, Then la llave
  de `dim_persona` queda en minúsculas (Art. 2.2).
- **AC-007**: Given un monto, When se serializa, Then es `Decimal`/cadena y
  nunca `float` (Art. 2.3).
- **AC-008**: Given un estado de viaje/pago, When se homologa, Then se aplica la
  tabla 1:1 de esta spec; un valor desconocido aborta la corrida con error
  explícito (Art. 8.2).
- **AC-009**: Given el conector Neon, When se inspeccionan sus sentencias, Then
  todas son `SELECT` y no hay `INSERT`/`UPDATE`/`DELETE`/DDL contra OLTP.
- **AC-010**: Given el conector Atlas con colecciones inexistentes, When se
  ejecuta el `dry-run`, Then no falla y registra la ausencia como «sin cambios».
- **AC-011**: Given el DDL propuesto, When se valida estáticamente, Then crea
  `etl.etl_checkpoint` y el esquema en estrella, es idempotente y no se ha
  aplicado a ninguna BD (Art. 2.1).
- **AC-012**: Given un `INSERT ... ON CONFLICT`, When se repite una corrida con
  la misma llave natural, Then no hay filas duplicadas en el DW. `[DW-PENDIENTE]`
- **AC-013**: Given `DW_DSN` válido, When se ejecuta la carga real, Then el DW
  recibe las dimensiones y hechos con sus FK y el checkpoint avanza en la misma
  transacción. `[DW-PENDIENTE]`
- **AC-014**: Given los logs de una corrida, When se inspeccionan, Then no
  contienen DSNs, URIs, contraseñas ni correos completos.
- **AC-015**: Given el proceso en marcha, When recibe `SIGTERM`, Then cierra
  conexiones y termina con código 0 (Art. 7.5).
- **AC-016**: Given que `OLTP_TEST_DSN`/`ATLAS_TEST_URI` no están definidas,
  When se ejecuta `pytest`, Then las pruebas de integración se omiten con aviso
  y ninguna AC `[DW-PENDIENTE]` se marca como superada.
- **AC-017**: Given que no hay DW, When se buscan conexiones al DW en las suites
  ejecutadas, Then no existe ninguna; solo el DDL propuesto y el sink `dry-run`.

## Fuera de alcance

- Aprovisionamiento del cluster/DW, aplicación del DDL, carga real y verificación
  de FK en el DW → `[DW-PENDIENTE]`.
- Colecciones de negocio de `db_delivery` (`021`…`024`): solo se prepara el
  conector con dobles; no hay extracciones reales de Atlas todavía.
- Cambios en `auth-service`, `api-viajes`, `api-delivery`, `cache-service`,
  gateway, `.proto`, `constitucion.md`, `db/init.sql` ni `db/schema.dbml`.
- Escrituras en Neon OLTP o en Atlas; borrado físico; producción; DW real en
  pruebas (Art. 6.3, ADR-0001).
- Docker, scheduler, HTTP/gRPC, UI, auditoría y RBAC del ETL.

## Estados y mapeo al DW

Homologación decidida en el ETL (Art. 8.2), 1:1, sin alterar los enum operativos:

| Fuente | Estado operativo | Estado homologado |
|---|---|---|
| `viaje.estado` | `SOLICITADO` | `SOLICITADO` |
| `viaje.estado` | `EN_CURSO` | `EN_CURSO` |
| `viaje.estado` | `COMPLETADO` | `COMPLETADO` |
| `viaje.estado` | `CANCELADO` | `CANCELADO` |
| `pago_viaje.estado_pago` | `PENDIENTE` | `PENDIENTE` |
| `pago_viaje.estado_pago` | `APROBADO` | `APROBADO` |
| `pago_viaje.estado_pago` | `RECHAZADO` | `RECHAZADO` |

El ETL es el único lugar donde se decide este mapeo; los servicios siguen
usando sus enums. `dim_estado` guarda el código homologado, no el operativo.
La baja lógica (`activo` en `zona`/`conductor`/`vehiculo`) se conserva como
atributo de dimensión, nunca como `DELETE` (Art. 2.4).

## Preguntas abiertas

- Ninguna de diseño: Q1…Q5 están resueltas. La única compuerta pendiente es la
  **aprobación de esta spec** para poder escribir `plan.md` y, después,
  `tasks.md`.
