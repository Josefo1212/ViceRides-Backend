"""Interfaz de destino: el orquestador no conoce el DW (NFR-004)."""

from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

from etl_worker.extract.base import Fila


class Sink(Protocol):
    """Persiste un lote ya transformado y devuelve el archivo escrito."""

    def write(self, entity: str, filas: Sequence[Fila], run_id: str) -> Path: ...
