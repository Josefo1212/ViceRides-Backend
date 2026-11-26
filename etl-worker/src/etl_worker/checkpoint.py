"""Marcas de agua del `dry-run`, por `(source, entity)` (FR-007)."""

import os
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import orjson

from etl_worker.errors import CheckpointError


@dataclass(frozen=True)
class Checkpoint:
    """Última marca procesada; `None` significa «sin corridas previas»."""

    watermark: str | None = None
    last_id: str | None = None
    rows: int = 0


class CheckpointStore:
    """Archivo JSON local, escrito de forma atómica (temporal + `replace`)."""

    def __init__(self, ruta: Path | str) -> None:
        self._ruta = Path(ruta)

    def leer(self, source: str, entity: str) -> Checkpoint:
        if not self._ruta.exists():
            return Checkpoint()
        try:
            datos = orjson.loads(self._ruta.read_bytes())
        except (orjson.JSONDecodeError, OSError) as exc:
            raise CheckpointError(f"checkpoint ilegible: {self._ruta.name}") from exc
        if not isinstance(datos, dict):
            raise CheckpointError(f"checkpoint inválido: {self._ruta.name}")

        valor = datos.get(self._clave(source, entity))
        if not isinstance(valor, dict):
            return Checkpoint()
        return Checkpoint(
            watermark=valor.get("watermark"),
            last_id=valor.get("lastId"),
            rows=int(valor.get("rows", 0)),
        )

    def avanzar(self, source: str, entity: str, punto: Checkpoint) -> None:
        actual = self.leer(source, entity)
        if not self._es_mas_reciente(punto, actual):
            return

        datos: dict[str, object]
        if self._ruta.exists():
            try:
                leidos = orjson.loads(self._ruta.read_bytes())
                datos = leidos if isinstance(leidos, dict) else {}
            except (orjson.JSONDecodeError, OSError) as exc:
                raise CheckpointError(f"checkpoint ilegible: {self._ruta.name}") from exc
        else:
            datos = {}

        datos[self._clave(source, entity)] = {
            "watermark": punto.watermark,
            "lastId": punto.last_id,
            "rows": punto.rows,
            "updatedAt": datetime.now(UTC).isoformat(),
        }

        self._ruta.parent.mkdir(parents=True, exist_ok=True)
        temporal = self._ruta.with_name(f"{self._ruta.name}.tmp")
        try:
            temporal.write_bytes(orjson.dumps(datos, option=orjson.OPT_INDENT_2))
            os.replace(temporal, self._ruta)
        except OSError as exc:
            temporal.unlink(missing_ok=True)
            raise CheckpointError(f"checkpoint no se pudo avanzar: {exc}") from exc

    @staticmethod
    def _clave(source: str, entity: str) -> str:
        return f"{source}:{entity}"

    @staticmethod
    def _es_mas_reciente(candidato: Checkpoint, actual: Checkpoint) -> bool:
        if candidato.watermark is None:
            return False
        if actual.watermark is None:
            return True
        if candidato.watermark != actual.watermark:
            return candidato.watermark > actual.watermark
        return (candidato.last_id or "") > (actual.last_id or "")
