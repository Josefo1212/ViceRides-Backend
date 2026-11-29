"""T-011 / FR-012 / AC-011 / AC-017: DDL propuesto, validado sin ejecutarlo."""

import re
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]
DDL = RAIZ / "db" / "migrations" / "001_dw_star.sql"
SRC = RAIZ / "src"

TABLAS = {
    "etl_checkpoint",
    "dim_persona",
    "dim_geografia",
    "dim_conductor",
    "dim_vehiculo",
    "dim_estado",
    "fact_viaje",
    "fact_pago",
}


def _sql() -> str:
    return DDL.read_text(encoding="utf-8")


def _ejecutable(sql: str) -> str:
    return "\n".join(linea.split("--", 1)[0] for linea in sql.splitlines())


def test_ddl_existe_y_crea_las_ocho_tablas() -> None:
    sql = _sql()

    assert "CREATE SCHEMA IF NOT EXISTS etl;" in sql
    assert set(re.findall(r"CREATE TABLE IF NOT EXISTS etl\.(\w+)", sql)) == TABLAS


def test_todo_es_idempotente() -> None:
    sql = _sql()

    assert len(re.findall(r"CREATE TABLE", sql)) == len(TABLAS)
    assert len(re.findall(r"CREATE TABLE IF NOT EXISTS", sql)) == len(TABLAS)


def test_llaves_naturales_y_referencias() -> None:
    sql = _sql()

    assert "PRIMARY KEY (source, entity)" in sql
    assert "email varchar(320) PRIMARY KEY" in sql
    for referencia in (
        "REFERENCES etl.dim_persona (email)",
        "REFERENCES etl.dim_conductor (conductor_id)",
        "REFERENCES etl.dim_geografia (zona_id)",
        "REFERENCES etl.dim_estado (codigo)",
        "REFERENCES etl.fact_viaje (viaje_id)",
    ):
        assert referencia in sql


def test_tipos_decimales_y_baja_logica() -> None:
    sql = _ejecutable(_sql()).upper()

    for tipo in ("NUMERIC(3,2)", "NUMERIC(10,2)", "NUMERIC(14,4)", "TIMESTAMPTZ"):
        assert tipo in sql
    assert sql.count("ACTIVO BOOLEAN NOT NULL") >= 3
    for prohibido in ("DOUBLE PRECISION", "FLOAT", "MONEY", "SERIAL", "BIGSERIAL"):
        assert not re.search(rf"\b{prohibido}\b", sql)


def test_sin_dml_ni_ddl_destructivo_ejecutable() -> None:
    codigo = _ejecutable(_sql()).upper()

    for prohibida in ("INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "TRUNCATE"):
        assert not re.search(rf"\b{prohibida}\b", codigo)


def test_on_conflict_queda_documentado_para_el_loader() -> None:
    assert "INSERT ... ON CONFLICT" in _sql()


def test_la_suite_no_ejecuta_el_ddl(monkeypatch: pytest.MonkeyPatch) -> None:
    import psycopg

    def prohibida(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("la suite no debe conectar al DW")

    monkeypatch.setattr(psycopg, "connect", prohibida)

    assert "CREATE TABLE IF NOT EXISTS" in _sql()  # solo lectura del archivo
    conectan = [
        archivo.name
        for archivo in SRC.rglob("*.py")
        if "psycopg.connect" in archivo.read_text(encoding="utf-8")
    ]
    assert conectan == ["conexiones.py"]  # único punto que abre sockets
    for archivo in SRC.rglob("*.py"):
        assert "001_dw_star" not in archivo.read_text(encoding="utf-8")
