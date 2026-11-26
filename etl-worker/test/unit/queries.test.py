"""T-003 / FR-003 / FR-006 / AC-004 / AC-009: catálogo de SQL de solo lectura."""

import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from etl_worker.errors import ErrorEtl
from etl_worker.queries import QueryDef, load_queries

ROOT = Path(__file__).resolve().parents[2]
ENTIDADES = {
    "entidad_federal",
    "ciudad",
    "persona",
    "usuario_email",
    "zona",
    "conductor",
    "vehiculo",
    "viaje",
    "pago_viaje",
}


def test_catalogo_cubre_todas_las_entidades() -> None:
    catalogo = load_queries(ROOT / "queries.yaml")

    assert set(catalogo) == ENTIDADES
    for nombre, consulta in catalogo.items():
        assert consulta.description, nombre
        assert consulta.sql.lstrip().upper().startswith("SELECT"), nombre
        marcadores = [int(m) for m in re.findall(r"\$(\d+)", consulta.sql)]
        assert (max(marcadores) if marcadores else 0) == len(consulta.params), nombre


def test_catalogo_rechaza_dml() -> None:
    catalogo = load_queries(ROOT / "queries.yaml")

    for nombre, consulta in catalogo.items():
        sql = consulta.sql.upper()
        for prohibida in (" INSERT ", " UPDATE ", " DELETE ", " CREATE ", " ALTER ", " DROP "):
            assert prohibida not in f" {sql} ", f"{nombre} contiene {prohibida}"


def test_catalogo_invalido_falla(tmp_path: Path) -> None:
    archivo = tmp_path / "mal.yaml"
    archivo.write_text(
        '{"persona": {"description": "x", "params": ["a"], '
        '"sql": "SELECT id FROM public.persona WHERE id = $1 AND id = $2", '
        '"id_type": "uuid"}}',
        encoding="utf-8",
    )

    with pytest.raises(ErrorEtl, match="params|BATCH"):
        load_queries(archivo)


def test_tipo_de_query_es_inmutable() -> None:
    consulta = QueryDef(
        description="x", params=["limit"], sql="SELECT 1 LIMIT $1", id_type="int"
    )

    with pytest.raises(ValidationError):
        consulta.description = "otro"  # type: ignore[misc]
