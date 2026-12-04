"""T-003 / AC-004 / AC-009: extractor Neon parametrizado y de solo lectura."""

import re
from pathlib import Path

from etl_worker.extract.base import Cursor, Fila
from etl_worker.extract.neon import ExtraccionError, NeonSource
from etl_worker.queries import load_queries

ROOT = Path(__file__).resolve().parents[2]


class CursorFalso(Cursor):
    def __init__(self, filas: list[Fila]) -> None:
        self.filas = filas
        self.llamadas: list[tuple[str, tuple[object, ...]]] = []

    def execute(self, sql: str, params: tuple[object, ...]) -> None:
        self.llamadas.append((sql, params))

    def fetchall(self) -> list[Fila]:
        return self.filas


def _fuente(cursor: CursorFalso) -> NeonSource:
    def connect() -> Cursor:
        return cursor

    return NeonSource(connect, load_queries(ROOT / "queries.yaml"))


def test_incremental_usar_tupla_y_id_tipado() -> None:
    cursor = CursorFalso([{"id": "abc", "updated_at": "2026-11-25T12:00:00+00:00"}])

    filas = _fuente(cursor).fetch("persona", "2026-11-25T10:00:00+00:00", "abc", 10)

    assert len(filas) == 1
    sql, params = cursor.llamadas[0]
    assert "(updated_at, id) >" in sql
    assert sql.count("%s") == 4  # $n del catálogo -> %s de psycopg
    assert params == ("2026-11-25T10:00:00+00:00", "2026-11-25T10:00:00+00:00", "abc", 10)


def test_zona_convierte_id_entero() -> None:
    cursor = CursorFalso([{"id": 7, "updated_at": "2026-11-25T12:00:00+00:00"}])

    _fuente(cursor).fetch("zona", "2026-11-25T10:00:00+00:00", "7", 50)

    sql, params = cursor.llamadas[0]
    assert sql.count("%s") == 4
    assert params == ("2026-11-25T10:00:00+00:00", "2026-11-25T10:00:00+00:00", 7, 50)


def test_snapshot_de_catalogo_sin_marca() -> None:
    cursor = CursorFalso([{"id": 1, "nombre": "ciudad"}])

    filas = _fuente(cursor).fetch("ciudad", None, None, 5)

    assert filas == [{"id": 1, "nombre": "ciudad"}]
    sql, params = cursor.llamadas[0]
    assert "ORDER BY c.id" in sql
    assert params == (5,)


def test_id_invalido_aborta_con_error_tipado() -> None:
    cursor = CursorFalso([])

    try:
        _fuente(cursor).fetch("zona", "2026-11-25T10:00:00+00:00", "no-entero", 1)
    except ExtraccionError as exc:
        assert "zona" in str(exc)
    else:
        raise AssertionError("se esperaba ExtraccionError")


def test_sql_ejecutado_es_solo_select() -> None:
    cursor = CursorFalso([])

    _fuente(cursor).fetch("viaje", "2026-11-25T10:00:00+00:00", "id", 10)

    sql = cursor.llamadas[0][0].upper()
    assert sql.lstrip().startswith("SELECT")
    for prohibida in ("INSERT", "UPDATE", "DELETE", "CREATE", "DROP"):
        assert re.search(rf"\b{prohibida}\b", sql) is None
