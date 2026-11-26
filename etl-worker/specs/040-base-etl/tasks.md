# Tasks — 040-base-etl

**Estado:** BORRADOR — compuerta de Tasks **pendiente de aprobación**. La spec
y el plan fueron aprobados el 2026-11-25. **No se ha escrito código de
producción**: cada tarea se ejecuta solo después de aprobado este archivo
(`agent.md` §2). Tampoco existe el DW: no se ejecuta DDL ni se abre conexión a
Neon, Atlas ni DW.

## Convenciones

- **Prueba primero:** cada tarea empieza escribiendo la prueba que falla y
  nombra el `AC-xxx`/`FR-xxx` que cubre. No se marca terminada sin prueba en
  verde, `ruff check`, `mypy --strict` y `pytest`.
- **Una tarea = un commit:** `feat(etl): ... [T-00N]` (Conventional Commits).
  La documentación usa `docs(etl): ... [T-012]`.
- **Verificación por tarea:** `uv run pytest -q`, `uv run ruff check .` y
  `uv run mypy --strict src`. Las pruebas de integración se omiten con aviso si
  no hay `OLTP_TEST_DSN`/`ATLAS_TEST_URI`, y **nunca** apuntan a producción, al
  DW ni a Atlas de producción (Art. 6.3, ADR-0001).
- `[DW-PENDIENTE]` = no se puede verificar hasta que exista el DW. Se prueba
  con dobles o se deja explícitamente sin marcar; nunca se simula una carga
  real ni se aplica el DDL.
- Montos siempre `Decimal`; `email` siempre en minúsculas; sin ORM; sin SQL
  concatenado; sin secretos en código, logs ni ejemplos.

## Bloque A — cimientos

### T-001 — Andamiaje Python autónomo

- **Objetivo:** crear `etl-worker/` como proyecto independiente:
  `pyproject.toml` (Python 3.12, dependencias `psycopg[binary]`, `pymongo`,
  `pydantic`, `orjson`; herramientas `pytest`, `ruff`, `mypy`), `uv.lock`,
  `.python-version`, `.gitignore` (excluye `.env`, `.venv`, `__pycache__`,
  `output/`, `.etl/`), configuración de pytest/ruff/mypy en `pyproject.toml` y
  `src/etl_worker/__init__.py`. Sin workspaces ni dependencias locales
  compartidas.
- **Prueba primero:** `test/unit/smoke.test.py` importa `etl_worker` y valida
  que las herramientas están configuradas; `uv run pytest -q` falla con
  `ModuleNotFoundError` (rojo).
- **Cubre:** FR-001, NFR-001, NFR-003, AC-001.
- **Depende de:** nada.
- **Commit:** `feat(etl): andamiaje Python y configuración de herramientas [T-001]`.

### T-002 — Configuración fail-fast y `.env.example`

- **Objetivo:** `src/etl_worker/config.py` con `pydantic`: valida al arrancar,
  `ConfigError` nombra la variable ausente **sin imprimir su valor**;
  `DW_DSN` ausente ⇒ `dry-run`, y en `040` definida ⇒ error explícito «carga
  real no disponible sin DW» sin intentar conexión. `errors.py` con errores
  tipados. `.env.example` documenta todas las variables con valores inocuos.
- **Prueba primero:** `test/unit/config.test.py` — variable obligatoria ausente
  produce error con su nombre y sin su valor (AC-002); configuración de
  `dry-run` válida no exige DSNs (AC-003).
- **Cubre:** FR-002, AC-002, AC-003, AC-017.
- **Depende de:** T-001.
- **Commit:** `feat(etl): configuración pydantic y env.example [T-002]`.

## Bloque B — fuentes de solo lectura

### T-003 — Catálogo de queries y extractor Neon

- **Objetivo:** `queries.yaml` con `description`/`params`/`sql` por entidad;
  `queries.py` valida el catálogo al arrancar (falla si falta entrada o el
  `$n` más alto no coincide con `params`); `extract/base.py` con `Source` y
  `Row`; `extract/neon.py` con `psycopg` solo `SELECT` parametrizados y filtro
  de tupla `(updated_at, id) > ($1, $2)`, orden fijo y `LIMIT`. Montos leídos
  como `Decimal`. Sin prepared statements con nombre.
- **Prueba primero:** `test/unit/queries.test.py` (catálogo inválido falla) y
  `test/unit/neon_extractor.test.py` (cursor doble: llama `execute` con
  parámetros, orden estable, marca estricta, sin DML). Un escáner estático del
  YAML confirma que no hay `INSERT`/`UPDATE`/`DELETE`/DDL (AC-009).
- **Cubre:** FR-003, FR-006, AC-004, AC-009, NFR-004.
- **Depende de:** T-002.
- **Nota:** `test/integration/test_neon_queries.py` valida las queries contra
  `OLTP_TEST_DSN` si está definida; se omite con aviso si falta. Nunca contra
  producción ni al DW.
- **Commit:** `feat(etl): catálogo de queries y extractor Neon [T-003]`.

### T-004 — Conector Atlas preparado con doble en memoria

- **Objetivo:** `extract/atlas.py` abre `db_delivery` en solo lectura, lee con
  `find(..., sort=[("updatedAt", 1), ("_id", 1)])` y filtra por
  `(updatedAt, _id)`; si la colección no existe, registra «sin cambios» y
  continúa. En `dry-run` se inyecta un doble en memoria; ninguna colección de
  negocio se modela todavía.
- **Prueba primero:** `test/unit/atlas_extractor.test.py` — el doble devuelve
  documentos con `updatedAt`, el lote respeta el orden y una colección ausente
  produce «sin cambios» sin excepción (AC-010). Se comprueba que no se llama
  `insert`/`update`/`delete`.
- **Cubre:** FR-004, FR-006, AC-010, NFR-004.
- **Depende de:** T-003.
- **Nota:** `test/integration/test_atlas.py` usa `ATLAS_TEST_URI` si existe; en
  caso contrario se omite con aviso.
- **Commit:** `feat(etl): conector Atlas de solo lectura con doble [T-004]`.

### T-005 — Checkpoint atómico y reintento

- **Objetivo:** `checkpoint.py` lee/escribe `.etl/checkpoints.json` por
  `(source, entity)` con `{ watermark, lastId, rows, updatedAt }`. Escritura
  atómica (temporal + `rename`). El lote solo avanza tras persistir; un fallo
  deja la marca anterior.
- **Prueba primero:** `test/unit/checkpoint.test.py` — dos corridas con la
  misma marca no avanzan; tras un error de transformación el archivo sigue
  en la marca anterior (AC-005).
- **Cubre:** FR-007, AC-005.
- **Depende de:** T-003.
- **Commit:** `feat(etl): checkpoint atómico por entidad [T-005]`.

## Bloque C — transformación

### T-006 — Homologación de estados y llave de persona

- **Objetivo:** `transform/states.py` con la tabla 1:1 de la spec; valor
  desconocido ⇒ `EstadoNoHomologadoError` con el valor sin PII.
  `transform/persona.py` normaliza `email` con `.strip().lower()`; la llave de
  `dim_persona` queda en minúsculas.
- **Prueba primero:** `test/unit/transform_states.test.py` y
  `test/unit/transform_persona.test.py` — mapeo de los siete estados, error
  explícito ante uno desconocido (AC-008) y email normalizado (AC-006).
- **Cubre:** FR-009, FR-011, AC-006, AC-008.
- **Depende de:** T-002.
- **Commit:** `feat(etl): homologación de estados y email normalizado [T-006]`.

### T-007 — Dimensiones

- **Objetivo:** `transform/geografia.py`, `flota.py` y la dimensión de estados:
  producen filas con la forma de `dim_geografia`, `dim_persona`,
  `dim_conductor`, `dim_vehiculo` y `dim_estado` según `data-model.md`.
  Conservan `activo` como atributo, sin borrado físico. Montos como `Decimal`.
- **Prueba primero:** `test/unit/transform_dimensions.test.py` — FK por email
  normalizado, catálogos combinados, baja lógica conservada y
  `calificacion_promedio` como `Decimal` (AC-006/AC-007).
- **Cubre:** FR-008, FR-010, FR-011, AC-006, AC-007.
- **Depende de:** T-006.
- **Commit:** `feat(etl): transformación de dimensiones [T-007]`.

### T-008 — Hechos de viaje y pago

- **Objetivo:** `transform/viajes.py` y `transform/pagos.py`: producen
  `fact_viaje` y `fact_pago` con llaves naturales, FK a dimensiones y estado
  homologado. Todos los montos y tasas como `Decimal`.
- **Prueba primero:** `test/unit/transform_facts.test.py` — montos `Decimal`,
  `email` del pasajero en minúsculas, FK de estado y viaje, y error ante estado
  desconocido (AC-007/AC-008).
- **Cubre:** FR-008, FR-009, FR-010, AC-007, AC-008.
- **Depende de:** T-006, T-007.
- **Commit:** `feat(etl): transformación de hechos de viaje y pago [T-008]`.

## Bloque D — salida y operación

### T-009 — Sink `dry-run` y orquestación CLI

- **Objetivo:** `load/base.py` (interfaz `Sink`) y `load/dry_run.py` escriben
  `output/<entity>.jsonl` con `Decimal` como cadena y timestamps ISO UTC, de
  forma atómica. `run.py` orquesta dimensiones → hechos y actualiza el
  checkpoint después de persistir; `cli.py` expone `python -m etl_worker
  --dry-run` (por defecto) y `--entity`. Sin conexiones en el modo `dry-run`.
- **Prueba primero:** `test/unit/dry_run.test.py` y `test/unit/run.test.py` —
  JSONL con montos en cadena (AC-007), segunda corrida incremental (AC-004),
  checkpoint intacto ante error (AC-005) y ninguna llamada a un cliente de DW
  (AC-003/AC-017).
- **Cubre:** FR-005, FR-006, FR-007, FR-010, AC-003, AC-004, AC-005, AC-007,
  AC-017.
- **Depende de:** T-005, T-007, T-008.
- **Commit:** `feat(etl): sink dry-run y orquestación CLI [T-009]`.

### T-010 — Logs JSON, señales y fallo de arranque

- **Objetivo:** `logging.py` emite JSON por línea con `runId`, entidad,
  `watermark`, `rows` y `mode`, sin DSNs, URIs, contraseñas ni correos completos.
  `cli.py` instala manejadores de `SIGINT`/`SIGTERM` que cierran conexiones
  abiertas y salen con código 0; `DW_DSN` definida en `040` aborta sin conectar.
- **Prueba primero:** `test/unit/logging.test.py` y `test/unit/cli.test.py` —
  redacción de secretos y PII (AC-014), señal con `exit(0)` (AC-015) y error
  explícito con `DW_DSN` sin llamadas a `psycopg.connect` (AC-017).
- **Cubre:** FR-014, FR-015, AC-014, AC-015, AC-017.
- **Depende de:** T-009.
- **Commit:** `feat(etl): logs estructurados y apagado ordenado [T-010]`.

## Bloque E — DDL propuesto y cierre

### T-011 — DDL del DW propuesto, nunca aplicado

- **Objetivo:** `db/migrations/001_dw_star.sql` con `CREATE SCHEMA IF NOT
  EXISTS`, `CREATE TABLE IF NOT EXISTS` para `etl.etl_checkpoint` y las seis
  tablas de `data-model.md`, con llaves naturales y `ON CONFLICT` previsto para
  el loader futuro. Solo hacia adelante e idempotente; no toca `db/init.sql`
  ni `db/schema.dbml`.
- **Prueba primero:** `test/unit/ddl.test.py` — validación estática del SQL:
  contiene todas las tablas y `etl_checkpoint`, usa `IF NOT EXISTS`, no contiene
  `INSERT`/`UPDATE`/`DELETE` contra OLTP y la suite no ejecuta el archivo
  (AC-011). Cualquier conexión al DW durante la suite falla la prueba.
- **Cubre:** FR-012, AC-011, AC-017.
- **Depende de:** T-008.
- **Bloqueo:** la aprobación de la spec autoriza **redactar** el DDL; su
  aplicación requiere aprobación explícita posterior y un DW disponible
  (Art. 9.5). Queda `[DW-PENDIENTE]`.
- **Commit:** `feat(etl): DDL propuesto del esquema estrella [T-011]`.

### T-012 — Documentación y DoD parcial

- **Objetivo:** `README.md` y ampliación de `.gitignore`/`.env.example` con el
  modo `dry-run`, la lista de fuentes, los comandos de verificación y la nota
  de que el DW, la carga real, AC-012 y AC-013 están `[DW-PENDIENTE]`.
  Actualizar la bitácora con el cierre parcial.
- **Prueba primero:** ampliar `test/unit/dod.test.py` para exigir README,
  `.env.example`, marcadores `[DW-PENDIENTE]` y ausencia de conexiones al DW en
  el código de producción; `uv run pytest -q` falla primero con `ENOENT`.
- **Cubre:** FR-016, FR-017, NFR-005, AC-001, AC-016, AC-017.
- **Depende de:** T-011.
- **Commit:** `docs(etl): README y cierre parcial de 040 [T-012]`.

### T-013 — Verificación final (sin commit)

- **Objetivo:** ejecutar `uv sync`, `uv run pytest -q`, `uv run ruff check .` y
  `uv run mypy --strict src`; confirmar que las integraciones sin DSN se omiten
  con aviso y que no se ha aplicado DDL ni abierto conexión a DW/OLTP/Atlas.
- **Cubre:** AC-001, AC-016, AC-017.
- **Depende de:** T-012.
- **Commit:** ninguno (solo verificación).

## Trazabilidad rápida

| FR / AC | Tareas |
|---|---|
| FR-001, AC-001 | T-001, T-012, T-013 |
| FR-002, AC-002 | T-002 |
| FR-003, AC-009 | T-003 |
| FR-004, AC-010 | T-004 |
| FR-005, AC-003, AC-017 | T-002, T-009, T-010, T-011, T-012 |
| FR-006, AC-004 | T-003, T-004, T-009 |
| FR-007, AC-005 | T-005, T-009 |
| FR-008, FR-010, AC-007 | T-007, T-008, T-009 |
| FR-009, AC-008 | T-006, T-008 |
| FR-011, AC-006 | T-006, T-007, T-008 |
| FR-012, AC-011 | T-011 |
| FR-013, AC-012, AC-013 | `[DW-PENDIENTE]` — sin tarea de implementación en `040` |
| FR-014, AC-014 | T-010 |
| FR-015, AC-015 | T-010 |
| FR-016, FR-017, AC-016 | T-012, T-013 |
