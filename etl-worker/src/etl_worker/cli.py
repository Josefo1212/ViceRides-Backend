"""CLI del worker: en `040` solo existe el modo `dry-run`."""

import argparse
import signal
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from etl_worker.checkpoint import CheckpointStore
from etl_worker.config import load_config
from etl_worker.errors import ConfigError, ErrorEtl
from etl_worker.extract.base import Fila
from etl_worker.load.dry_run import DryRunSink
from etl_worker.run import ORDEN, correr
from etl_worker.shutdown import Apagado, instalar_apagado


@dataclass(frozen=True)
class Args:
    """Opciones aceptadas por el proceso CLI."""

    dry_run: bool
    entity: str | None


def parse_args(argv: Sequence[str] | None = None) -> Args:
    parser = argparse.ArgumentParser(prog="etl-worker")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        default=True,
        help="usa dobles y no abre conexiones (único modo en 040)",
    )
    parser.add_argument("--entity", default=None, help="procesa solo una entidad")
    espacio = parser.parse_args(argv)
    return Args(dry_run=espacio.dry_run, entity=espacio.entity)


class _FuenteVacia:
    """Fuente sin I/O: en 040 no hay datos operativos disponibles."""

    def fetch(
        self,
        entity: str,
        watermark: str | None,
        last_id: str | None,
        limit: int,
    ) -> list[Fila]:
        del entity, watermark, last_id, limit
        return []


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    anterior_int = signal.getsignal(signal.SIGINT)
    anterior_term = signal.getsignal(signal.SIGTERM)
    instalar_apagado(Apagado())
    try:
        config = load_config()
        if not config.dry_run or not args.dry_run:
            raise ConfigError("carga real no disponible sin DW")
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
