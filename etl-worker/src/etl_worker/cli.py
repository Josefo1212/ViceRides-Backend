"""CLI del worker: `dry-run` por defecto; `--load` habilita la carga real al DW."""

import argparse
import signal
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast
from uuid import uuid4

from etl_worker.carga import cargar
from etl_worker.checkpoint import CheckpointStore
from etl_worker.conexiones import asegurar_esquema_dw, conectar_dw, conectar_oltp
from etl_worker.config import Config, load_config
from etl_worker.errors import ConfigError, ErrorEtl
from etl_worker.extract.atlas import AtlasSource, Coleccion
from etl_worker.extract.base import Fila, Source
from etl_worker.extract.neon import NeonSource
from etl_worker.load.dry_run import DryRunSink
from etl_worker.queries import load_queries
from etl_worker.run import ORDEN, correr
from etl_worker.shutdown import Apagado, instalar_apagado

ENTIDADES_MONGO: tuple[str, ...] = ("pedidos", "comercios", "repartidores")


@dataclass(frozen=True)
class Args:
    """Opciones aceptadas por el proceso CLI."""

    dry_run: bool
    entity: str | None
    load: bool


def parse_args(argv: Sequence[str] | None = None) -> Args:
    parser = argparse.ArgumentParser(prog="etl-worker")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        default=True,
        help="usa dobles y no abre conexiones (modo por defecto)",
    )
    parser.add_argument(
        "--load",
        action="store_true",
        help="carga real al DW; exige OLTP_DSN, ATLAS_URI y DW_DSN",
    )
    parser.add_argument("--entity", default=None, help="procesa solo una entidad (dry-run)")
    espacio = parser.parse_args(argv)
    return Args(dry_run=not espacio.load, entity=espacio.entity, load=espacio.load)


class _FuenteVacia:
    """Fuente sin I/O: el `dry-run` no abre conexiones."""

    def fetch(
        self,
        entity: str,
        watermark: str | None,
        last_id: str | None,
        limit: int,
    ) -> list[Fila]:
        del entity, watermark, last_id, limit
        return []


def _cargar_dw(config: Config) -> None:
    """Compone las fuentes reales y delega la transacción en `cargar`."""
    from pymongo import MongoClient

    # La carga real es opt-in por CLI (--load). Se permite en cualquier NODE_ENV
    # siempre que el operador provea los DSNs requeridos.
    if not config.oltp_dsn or not config.atlas_uri or not config.dw_dsn:
        raise ConfigError("carga real exige OLTP_DSN, ATLAS_URI y DW_DSN")

    catalogo = load_queries()
    oltp: Any | None = None
    dw: Any | None = None
    mongo: MongoClient[dict[str, Any]] | None = None
    try:
        oltp = conectar_oltp(config.oltp_dsn)
        dw = conectar_dw(config.dw_dsn)
        if config.dw_auto_init:
            asegurar_esquema_dw(dw, config.dw_schema)
        cursor_oltp = oltp.cursor()
        mongo = MongoClient(config.atlas_uri, serverSelectionTimeoutMS=5000)
        base = mongo.get_database(config.atlas_db)

        def fabrica(nombre: str) -> Coleccion | None:
            if nombre not in ENTIDADES_MONGO:
                return None
            return cast(Coleccion | None, base.get_collection(nombre))

        fuentes: dict[str, Source] = {
            nombre: NeonSource(lambda: cursor_oltp, catalogo) for nombre in catalogo
        }
        fuentes.update(
            {nombre: AtlasSource(fabrica, config.atlas_db) for nombre in ENTIDADES_MONGO}
        )
        cargar(config, fuentes, dw, uuid4().hex)
    finally:
        if mongo is not None:
            mongo.close()
        if dw is not None:
            dw.close()
        if oltp is not None:
            oltp.close()


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    anterior_int = signal.getsignal(signal.SIGINT)
    anterior_term = signal.getsignal(signal.SIGTERM)
    instalar_apagado(Apagado())
    try:
        config = load_config()
        if args.load:
            if args.entity is not None:
                raise ConfigError("--entity no aplica a la carga real")
            _cargar_dw(config)
        else:
            fuentes = {nombre: _FuenteVacia() for nombre in ORDEN}
            correr(
                config,
                fuentes,
                DryRunSink(Path("output")),
                CheckpointStore(config.checkpoint_path),
                (args.entity,) if args.entity else None,
            )
    except ErrorEtl as exc:
        print(f"etl-worker: {exc}")
        return 1
    finally:
        signal.signal(signal.SIGINT, anterior_int)
        signal.signal(signal.SIGTERM, anterior_term)
    return 0
