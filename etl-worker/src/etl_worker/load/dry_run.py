"""Sink de `dry-run`: JSONL por entidad, sin conexiones (FR-005)."""

import os
from collections.abc import Sequence
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from uuid import UUID

import orjson

from etl_worker.errors import LoadError
from etl_worker.extract.base import Fila
from etl_worker.transform.decimales import serializar_decimal


class DryRunSink:
    """Escribe `output/<entity>.jsonl` de forma atómica (temporal + replace)."""

    def __init__(self, directorio: Path | str) -> None:
        self._directorio = Path(directorio)

    def write(self, entity: str, filas: Sequence[Fila], run_id: str) -> Path:
        del run_id  # el nombre del archivo es estable para poder reintentar
        destino = self._directorio / f"{entity}.jsonl"
        temporal = destino.with_name(f"{destino.name}.tmp")
        lineas = [orjson.dumps(self._serializar(fila)) for fila in filas]
        contenido = b"\n".join(lineas)
        if lineas:
            contenido += b"\n"

        try:
            self._directorio.mkdir(parents=True, exist_ok=True)
            temporal.write_bytes(contenido)
            os.replace(temporal, destino)
        except (OSError, TypeError) as exc:
            temporal.unlink(missing_ok=True)
            raise LoadError(f"dry-run no pudo escribir {entity}") from exc
        return destino

    @classmethod
    def _serializar(cls, fila: Fila) -> Fila:
        return {clave: cls._valor(valor) for clave, valor in fila.items()}

    @classmethod
    def _valor(cls, valor: object) -> object:
        if isinstance(valor, Decimal):
            return serializar_decimal(valor)
        if isinstance(valor, (datetime, date)):
            return valor.isoformat()
        if isinstance(valor, UUID):
            return str(valor)
        if isinstance(valor, dict):
            return {clave: cls._valor(item) for clave, item in valor.items()}
        if isinstance(valor, list):
            return [cls._valor(item) for item in valor]
        return valor
