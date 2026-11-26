"""T-003 / NFR-005: valida las queries contra un Neon de **desarrollo**.

Se omite si no hay OLTP_TEST_DSN. Nunca apunta a producción ni al DW.
"""

import os
from pathlib import Path

import pytest

from etl_worker.queries import load_queries

ROOT = Path(__file__).resolve().parents[2]
DSN = os.environ.get("OLTP_TEST_URI") or os.environ.get("OLTP_TEST_DSN")
pytestmark = pytest.mark.skipif(not DSN, reason="falta OLTP_TEST_DSN (integración omitida)")


def test_todas_las_queries_compilan_en_neon() -> None:
    import psycopg

    catalogo = load_queries(ROOT / "queries.yaml")
    with psycopg.connect(DSN) as conexion:  # type: ignore[arg-type]
        with conexion.cursor() as cursor:
            for nombre, consulta in catalogo.items():
                parametros: tuple[object, ...] = (
                    (1,) if len(consulta.params) == 1 else (None, None, 1)
                )
                cursor.execute(consulta.sql, parametros)
                assert cursor.description, nombre
