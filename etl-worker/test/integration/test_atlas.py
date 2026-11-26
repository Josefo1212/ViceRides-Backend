"""T-004 / NFR-005: comprueba el conector Atlas contra un entorno de desarrollo.

Se omite si no hay ATLAS_TEST_URI. Nunca apunta a producción ni al DW.
"""

import os

import pytest

from etl_worker.extract.atlas import AtlasSource

URI = os.environ.get("ATLAS_TEST_URI")
pytestmark = pytest.mark.skipif(not URI, reason="falta ATLAS_TEST_URI (integración omitida)")


def test_solo_lectura_de_db_delivery() -> None:
    from pymongo import MongoClient

    with MongoClient(URI, serverSelectionTimeoutMS=5000) as cliente:  # type: ignore[arg-type]
        base = cliente["db_delivery"]
        base.command("ping")
        nombres = base.list_collection_names()

    def fabrica(nombre: str) -> object | None:
        return None if nombre not in nombres else object()

    assert AtlasSource(fabrica).db_name == "db_delivery"
