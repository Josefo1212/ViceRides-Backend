"""T-004 / FR-004 / AC-010: conector Atlas preparado y de solo lectura."""

from collections.abc import Mapping
from typing import Any

from etl_worker.extract.atlas import AtlasSource, Coleccion


class ColeccionFalsa(Coleccion):
    def __init__(self, documentos: list[dict[str, object]]) -> None:
        self.documentos = documentos
        self.llamadas: list[dict[str, object]] = []

    def find(
        self,
        filtro: Mapping[str, object],
        *,
        sort: list[tuple[str, int]],
        limit: int,
    ) -> list[dict[str, object]]:
        self.llamadas.append({"filtro": filtro, "sort": sort, "limit": limit})
        return self.documentos[:limit]


def _fuente(coleccion: Coleccion | None) -> AtlasSource:
    def fabrica(nombre: str) -> Coleccion | None:
        assert nombre == "pedido"
        return coleccion

    return AtlasSource(fabrica, db_name="db_delivery")


def test_coleccion_ausente_es_sin_cambios() -> None:
    filas = _fuente(None).fetch("pedido", None, None, 10)

    assert filas == []


def test_lectura_ordenada_y_limit() -> None:
    coleccion = ColeccionFalsa(
        [{"_id": 1, "updated_at": "2026-11-25T10:00:00+00:00", "estado": "ACTIVO"}]
    )

    filas = _fuente(coleccion).fetch("pedido", None, None, 5)

    assert len(filas) == 1
    llamada = coleccion.llamadas[0]
    assert llamada["filtro"] == {}
    assert llamada["sort"] == [("updated_at", 1), ("_id", 1)]
    assert llamada["limit"] == 5


def test_filtro_incremental_por_tupla() -> None:
    coleccion = ColeccionFalsa([])

    _fuente(coleccion).fetch("pedido", "2026-11-25T10:00:00+00:00", "id-1", 3)

    filtro = coleccion.llamadas[0]["filtro"]
    assert "$or" in filtro
    ramas: list[Any] = filtro["$or"]  # type: ignore[assignment]
    assert ramas[0] == {"updated_at": {"$gt": "2026-11-25T10:00:00+00:00"}}
    assert ramas[1] == {
        "updated_at": "2026-11-25T10:00:00+00:00",
        "_id": {"$gt": "id-1"},
    }


def test_solo_expone_find() -> None:
    metodos = {
        nombre
        for nombre in dir(ColeccionFalsa)
        if not nombre.startswith("_") and nombre not in {"find"}
    }

    assert "insert_one" not in metodos
    assert "update_one" not in metodos
    assert "delete_one" not in metodos
