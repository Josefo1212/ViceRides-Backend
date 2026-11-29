"""Conector Atlas de solo lectura, preparado para las colecciones de `021+`."""

from collections.abc import Callable, Iterable, Mapping
from typing import Protocol

from etl_worker.errors import ExtraccionError
from etl_worker.extract.base import Fila


class Coleccion(Protocol):
    """Interfaz mínima de lectura; una colección ausente se modela como None."""

    def find(
        self,
        filtro: Mapping[str, object],
        *,
        sort: list[tuple[str, int]],
        limit: int,
    ) -> Iterable[Mapping[str, object]]: ...


class AtlasSource:
    """Lee las colecciones de negocio con orden estable por `(updated_at, _id)`.

    La convención real de las colecciones es `created_at`/`updated_at`
    (snake_case), documentada en `api-delivery/README.md`; `updatedAt` quedó
    solo como convención propuesta. No hay ningún método de escritura: la única
    operación disponible es `find`. Una colección ausente se reporta como
    «sin cambios» devolviendo cero filas.
    """

    def __init__(
        self,
        fabrica: Callable[[str], Coleccion | None],
        db_name: str = "db_delivery",
    ) -> None:
        self._fabrica = fabrica
        self.db_name = db_name

    def fetch(
        self,
        entity: str,
        watermark: str | None,
        last_id: str | None,
        limit: int,
    ) -> list[Fila]:
        if limit <= 0:
            raise ExtraccionError(f"limit inválido para {entity}")
        coleccion = self._fabrica(entity)
        if coleccion is None:
            return []

        filtro: dict[str, object]
        if watermark is None:
            filtro = {}
        elif last_id is None:
            filtro = {"updated_at": {"$gt": watermark}}
        else:
            filtro = {
                "$or": [
                    {"updated_at": {"$gt": watermark}},
                    {"updated_at": watermark, "_id": {"$gt": last_id}},
                ]
            }

        documentos = coleccion.find(
            filtro,
            sort=[("updated_at", 1), ("_id", 1)],
            limit=limit,
        )
        return [self._normalizar(documento) for documento in documentos]

    @staticmethod
    def _normalizar(documento: Mapping[str, object]) -> Fila:
        fila: Fila = dict(documento)
        if "_id" in fila:
            fila["_id"] = str(fila["_id"])
        return fila
