"""Spec 041: loader real, paginación y transacción única del DW."""

from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from etl_worker.carga import cargar, leer_todo
from etl_worker.config import load_config
from etl_worker.errors import ExtraccionError, LoadError
from etl_worker.extract.base import Fila, Source
from etl_worker.load.dw import clave_ubicacion, dinero, fecha_key


class CursorFalso:
    def __init__(self) -> None:
        self.llamadas: list[tuple[str, tuple[object, ...]]] = []

    def execute(self, sql: str, params: Any = None) -> None:
        self.llamadas.append((sql, tuple(params or ())))

    def fetchone(self) -> tuple[object, ...] | None:
        sql = self.llamadas[-1][0]
        if "ultima_marca" in sql or "SELECT 1" in sql:
            return None
        if "SELECT " in sql and " FROM " in sql:
            columnas = sql.split("SELECT ", 1)[1].split(" FROM ", 1)[0]
            return tuple(
                date(2026, 1, 1) if "fecha" in nombre else 1
                for nombre in columnas.split(",")
            )
        if "RETURNING " in sql:
            columnas = sql.split("RETURNING ", 1)[1]
            return tuple(1 for _ in columnas.split(","))
        return (1,)

    def fetchall(self) -> list[tuple[object, ...]]:
        return []


class ConexionFalsa:
    def __init__(self) -> None:
        self.cursor_falso = CursorFalso()
        self.confirmaciones = 0
        self.reversiones = 0

    def cursor(self) -> CursorFalso:
        return self.cursor_falso

    def commit(self) -> None:
        self.confirmaciones += 1

    def rollback(self) -> None:
        self.reversiones += 1


class FuenteFalsa(Source):
    def __init__(self, filas: list[Fila]) -> None:
        self.filas = filas

    def fetch(
        self, entity: str, watermark: str | None, last_id: str | None, limit: int
    ) -> list[Fila]:
        del entity, watermark, last_id, limit
        return self.filas


class FuenteQueFalla(Source):
    def fetch(
        self, entity: str, watermark: str | None, last_id: str | None, limit: int
    ) -> list[Fila]:
        raise ExtraccionError(f"fallo al leer {entity}")


MARCA = "2026-11-29T10:00:00+00:00"


def _config() -> Any:
    return load_config({"NODE_ENV": "test", "BATCH_SIZE": "500"})


def _fuentes_base() -> dict[str, list[Fila]]:
    return {
        "entidad_federal": [{"id": 1, "nombre": "Miranda"}],
        "ciudad": [
            {
                "id": 1,
                "entidad_federal_id": 1,
                "nombre": "Caracas",
                "entidad_federal_nombre": "Miranda",
            }
        ],
        "persona": [
            {
                "id": "p1",
                "email": "ANA@EXAMPLE.COM",
                "nombres": "Ana",
                "apellidos": "Díaz",
                "ciudad_id": 1,
                "fecha_nacimiento": "1990-01-01",
                "created_at": MARCA,
                "updated_at": MARCA,
            }
        ],
        "usuario_email": [{"id": "u1", "email": "ana@example.com", "updated_at": MARCA}],
        "zona": [
            {"id": 1, "ciudad_id": 1, "nombre": "Centro", "activo": True, "updated_at": MARCA}
        ],
        "conductor": [
            {
                "id": "c1",
                "persona_id": "p1",
                "licencia": "L1",
                "disponible": True,
                "activo": True,
                "calificacion_promedio": Decimal("4.5"),
                "updated_at": MARCA,
            }
        ],
        "vehiculo": [
            {
                "id": "v1",
                "conductor_id": "c1",
                "marca": "Toyota",
                "modelo": "Corolla",
                "anio": 2020,
                "placa": "ABC123",
                "color": "rojo",
                "tipo_vehiculo": "CARRO",
                "activo": True,
                "updated_at": MARCA,
            }
        ],
        "viaje": [],
        "pago_viaje": [],
        "pedidos": [],
        "comercios": [],
        "repartidores": [],
    }


def test_fecha_key_usa_zona_de_venezuela() -> None:
    assert fecha_key("2026-11-29T02:30:00+00:00") == 20261128
    assert fecha_key("2026-11-29T04:30:00+00:00") == 20261129
    assert fecha_key(None) == 0


def test_dinero_acepta_decimal128_y_rechaza_float() -> None:
    class Decimal128Falso:
        def to_decimal(self) -> Decimal:
            return Decimal("12.34")

    assert dinero(Decimal128Falso()) == Decimal("12.34")
    with pytest.raises(LoadError):
        dinero(12.34)


def test_clave_ubicacion_normaliza_acentos() -> None:
    assert clave_ubicacion("Mérida", "Mérida", "Centro") == "merida|merida|centro"


def test_carga_confirma_una_sola_vez_y_usa_upserts() -> None:
    conexion = ConexionFalsa()

    resultado = cargar(
        _config(),
        {nombre: FuenteFalsa(filas) for nombre, filas in _fuentes_base().items()},
        conexion,
        "run-1",
    )

    assert resultado.run_id == "run-1"
    assert conexion.confirmaciones == 1
    assert conexion.reversiones == 0
    sql = " ".join(llamada[0] for llamada in conexion.cursor_falso.llamadas)
    assert "ON CONFLICT (email) DO UPDATE" in sql
    assert "ON CONFLICT (clave_norm) DO UPDATE" in sql
    assert "finalizado_en=now()" in sql
    assert "ultimo_id=CASE" in sql


def test_carga_revierte_todo_si_una_fuente_falla() -> None:
    conexion = ConexionFalsa()
    fuentes = {
        nombre: FuenteFalsa(filas) for nombre, filas in _fuentes_base().items()
    }
    fuentes["viaje"] = FuenteQueFalla()  # type: ignore[assignment]

    with pytest.raises(ExtraccionError):
        cargar(_config(), fuentes, conexion, "run-2")

    assert conexion.confirmaciones == 0
    assert conexion.reversiones == 1


def test_leer_todo_agota_paginas_con_cursor_compuesto() -> None:
    vistos: list[tuple[str | None, str | None, int]] = []

    class FuentePaginada(Source):
        def fetch(
            self, entity: str, watermark: str | None, last_id: str | None, limit: int
        ) -> list[Fila]:
            vistos.append((watermark, last_id, limit))
            if watermark is None:
                return [
                    {"id": "a", "updated_at": "2026-11-28T10:00:00+00:00"},
                    {"id": "b", "updated_at": "2026-11-28T11:00:00+00:00"},
                ]
            return [{"id": "c", "updated_at": "2026-11-28T12:00:00+00:00"}]

    filas = leer_todo(
        FuentePaginada(),
        "pedidos",
        load_config({"NODE_ENV": "test", "BATCH_SIZE": "2"}),
        None,
    )

    assert [fila["id"] for fila in filas] == ["a", "b", "c"]
    assert vistos[1][0] == "2026-11-28T11:00:00+00:00"
    assert vistos[1][1] == "b"

