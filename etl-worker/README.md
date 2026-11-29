# etl-worker

Worker de ETL de ViceRides (Fase 5). Extrae de Neon y Atlas **solo lectura**,
transforma al modelo del DW real de `db/dw_init.sql` y tiene dos modos:

- `--dry-run` (por defecto): usa dobles, no abre sockets y escribe
  `output/<entidad>.jsonl` de forma atómica.
- `--load` (opt-in): carga real al DW en **una sola transacción** con
  `INSERT ... ON CONFLICT`, bloqueada en `NODE_ENV=production`.

La base canónica del DW es `db/dw_init.sql`. El archivo
`etl-worker/db/migrations/001_dw_star.sql` queda ignorado por decisión del
responsable.

## Uso

```bash
uv sync
NODE_ENV=test uv run python -m etl_worker --dry-run
NODE_ENV=test uv run python -m etl_worker --dry-run --entity persona

# Carga real: requiere aprobación explícita y NODE_ENV != production
NODE_ENV=development \
OLTP_DSN='postgresql://.../oltp' \
ATLAS_URI='mongodb+srv://...' \
ATLAS_DB=ViceGo \
DW_DSN='postgresql://.../dw' \
uv run python -m etl_worker --load
```

`DATABASE_URL` se acepta como alias legado de `DW_DSN` (el `.env` local del
worker ya lo trae). Las credenciales nunca se imprimen: `Config.__repr__`
enmascara `*_dsn` y `atlas_uri`. `--entity` solo aplica al `dry-run`; con
`--load` se rechaza para no cargar una entidad huérfana.

## Fuentes y catálogo

| Fuente | Entidades | Marca de agua |
|---|---|---|
| Neon (OLTP) | `entidad_federal`, `ciudad`, `persona`, `usuario_email`, `zona`, `conductor`, `vehiculo`, `viaje`, `pago_viaje` | `(updated_at, id)`, con solape de 2 días |
| Atlas (`ViceGo`, antes `db_delivery`) | `pedidos`, `comercios`, `repartidores` | `(updated_at, _id)`, con solape de 2 días |

`queries.yaml` solo contiene `SELECT`; cualquier DML/DDL aborta el arranque.
Las consultas se guardan con `$n` y se traducen a `%s` en el extractor porque
ese es el marcador que exige `psycopg`. Las entidades pequeñas se envían como
snapshot; los hechos se paginan hasta agotar el cursor antes de avanzar la
marca. Los documentos de Mongo usan `updated_at` (snake_case), no `updatedAt`.

## Carga al DW

`src/etl_worker/conexiones.py` es el único punto que abre sockets. El
orquestador (`carga.py`) recibe las fábricas inyectadas y el loader
(`load/dw.py`) recibe la conexión ya abierta: las pruebas sustituyen ambos por
dobles. Todas las escrituras —dimensiones, hechos, `etl_lote` y
`etl_marca_agua`— ocurren en la misma transacción: un error revierte todo.

- **Idempotencia:** llaves naturales (`email`, `clave_norm`,
  `(tipo_servicio, categoria)`, `(comercio_id_origen, sku)`) y
  `UNIQUE (tipo_servicio, id_origen)` en `fact_operaciones`. Repetir la corrida
  actualiza, nunca duplica. Las líneas de pedido se reemplazan por operación.
- **Importes:** `Decimal128`/`Decimal`/cadena → `Decimal` → `numeric`. Nunca
  se envía `float` al DW.
- **Proveedores:** SCD tipo 2 por `hash_atributos` (incluye `activo`).
- **Vocabulario:** el ETL traduce `SOLICITADO/EN_CURSO/COMPLETADO/CANCELADO` a
  `PENDIENTE/EN_PROCESO/COMPLETADA/CANCELADA` y
  `PASAJERO/CONDUCTOR` a `CLIENTE/TRANSPORTISTA` en las dimensiones
  degeneradas; `dim_estado.estado_origen` conserva el valor de la fuente.
- **Advertencias:** usuarios inferidos, zonas sin equivalente en Neon, viajes
  en VES sin tasa, pedidos con descuadre o sin repartidor. Se guardan en
  `etl_lote.mensaje`; no contienen correos ni secretos.

## Verificación

```bash
uv run pytest -q
uv run ruff check .
uv run mypy --strict src
```

Las suites de integración se omiten con aviso si faltan `OLTP_TEST_DSN` o
`ATLAS_TEST_URI`. La validación SQL real se hizo contra un clúster PostgreSQL
**local efímero** con `db/dw_init.sql`: dos corridas consecutivas dejaron
`2` hechos y `1` línea (sin duplicados), `2` lotes en `OK` y `9` marcas
avanzadas; ni se cargó ni se modificó el DW de Neon.

**No se ejecutó ninguna carga contra Neon.** Hacerlo requiere autorización
explícita del responsable y comprobación posterior de conteos.
