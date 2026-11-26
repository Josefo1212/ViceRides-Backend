# etl-worker

Worker de ETL de ViceRides, spec `040-base-etl` (Fase 5). Extrae fuentes
operativas de solo lectura, transforma a un esquema estrella y escribe un
`dry-run` en JSONL. **No hay Data Warehouse disponible**: la carga real,
AC-012 y AC-013 están `[DW-PENDIENTE]`.

## Modo disponible: `dry-run`

Es el único modo de `040`. Con fuentes vacías (dobles) no abre ninguna conexión
y escribe `output/<entidad>.jsonl` de forma atómica (temporal + `replace`).
El checkpoint local `.etl/checkpoints.json` avanza solo después de persistir
cada lote; un error de transformación no avanza ninguna marca. Los logs son
JSON por línea con `runId`, entidad, watermark y `rows`, sin DSNs, correos
completos ni secretos.

```bash
uv sync
NODE_ENV=test uv run python -m etl_worker --dry-run
NODE_ENV=test uv run python -m etl_worker --dry-run --entity persona
```

Opciones: `--dry-run` (por defecto) y `--entity <nombre>` para procesar una
sola entidad.

## Fuentes

| Fuente | Uso en `040` | Entidades del catálogo |
|---|---|---|
| Neon (OLTP) | `SELECT` parametrizados por `(updated_at, id)` | `entidad_federal`, `ciudad`, `usuario_email`, `persona`, `zona`, `conductor`, `vehiculo`, `viaje`, `pago_viaje` |
| Atlas (`db_delivery`) | Conector de solo lectura; colecciones ausentes = «sin cambios» | `[DW-PENDIENTE]` para las colecciones de negocio de `021+` |

No se consulta `api-delivery` ni se escribe en las fuentes. `queries.yaml` solo
contiene `SELECT`; un `INSERT`/`UPDATE`/`DELETE` en el catálogo aborta el arranque.
Definir `DW_DSN` también aborta sin conectar.

## Verificación

```bash
uv run pytest -q
uv run ruff check .
uv run mypy --strict src
```

Las pruebas de integración se omiten con aviso si faltan `OLTP_TEST_DSN` o
`ATLAS_TEST_URI`; su omisión no marca como superadas las AC pendientes. Ninguna
suite conecta al DW ni aplica DDL.

## Pendiente del DW `[DW-PENDIENTE]`

- La carga real con transacción por entidad y `INSERT ... ON CONFLICT` por
  llave natural (FR-013).
- AC-012 (repetir una corrida sin duplicados en el DW) y AC-013 (FK y
  checkpoint en la misma transacción).
- `db/migrations/001_dw_star.sql` está versionado pero **no se aplica**: requiere
  un DW disponible y aprobación explícita. No toca `db/init.sql` ni
  `db/schema.dbml` del OLTP.

La bitácora del repositorio registra las compuertas aprobadas, cada tarea y el
cierre parcial de `040`.
