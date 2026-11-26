"""T-007 / FR-008 / FR-010 / AC-006 / AC-007: transformación de dimensiones."""

from decimal import Decimal

import pytest

from etl_worker.errors import TransformError
from etl_worker.transform.decimales import a_decimal
from etl_worker.transform.flota import transformar_conductor, transformar_vehiculo
from etl_worker.transform.geografia import transformar_geografia, transformar_persona
from etl_worker.transform.states import filas_dim_estado


def test_dim_geografia_combina_catalogos_y_conserva_activo() -> None:
    zonas = [
        {
            "id": 1,
            "ciudad_id": 10,
            "nombre": "Centro",
            "activo": False,
            "updated_at": "2026-11-25T10:00:00+00:00",
        }
    ]
    ciudades = [
        {
            "id": 10,
            "entidad_federal_id": 100,
            "nombre": "Caracas",
            "entidad_federal_nombre": "Miranda",
        }
    ]

    filas = transformar_geografia(zonas, ciudades)

    assert filas == [
        {
            "zona_id": 1,
            "ciudad_id": 10,
            "entidad_federal_id": 100,
            "zona_nombre": "Centro",
            "ciudad_nombre": "Caracas",
            "entidad_federal_nombre": "Miranda",
            "activo": False,
            "updated_at": "2026-11-25T10:00:00+00:00",
        }
    ]


def test_dim_persona_normaliza_email() -> None:
    fila = {
        "id": "uuid-1",
        "email": "Usuario@Example.COM",
        "nombres": "Ana",
        "apellidos": "Pérez",
        "ciudad_id": 10,
        "updated_at": "2026-11-25T10:00:00+00:00",
    }

    dim = transformar_persona(fila)

    assert dim["email"] == "usuario@example.com"
    assert dim["persona_id"] == "uuid-1"
    assert "cedula" not in dim


def test_dim_conductor_toma_email_de_persona() -> None:
    fila = {
        "id": "cond-1",
        "persona_id": "uuid-1",
        "licencia": "L-1",
        "disponible": True,
        "activo": False,
        "calificacion_promedio": "4.75",
        "updated_at": "2026-11-25T10:00:00+00:00",
    }

    dim = transformar_conductor(fila, {"uuid-1": "USUARIO@example.com"})

    assert dim["email"] == "usuario@example.com"
    assert dim["activo"] is False
    assert dim["calificacion_promedio"] == Decimal("4.75")


def test_dim_conductor_sin_persona_aborta() -> None:
    fila = {"id": "cond-1", "persona_id": "uuid-ausente", "calificacion_promedio": "5"}

    with pytest.raises(TransformError, match="persona"):
        transformar_conductor(fila, {})


def test_dim_vehiculo_conserva_baja_logica() -> None:
    fila = {
        "id": "veh-1",
        "conductor_id": "cond-1",
        "marca": "Toyota",
        "modelo": "Corolla",
        "anio": 2020,
        "placa": "ABC123",
        "color": "rojo",
        "tipo_vehiculo": "CARRO",
        "activo": True,
        "updated_at": "2026-11-25T10:00:00+00:00",
    }

    dim = transformar_vehiculo(fila)

    assert dim["vehiculo_id"] == "veh-1"
    assert dim["tipo_vehiculo"] == "CARRO"
    assert dim["activo"] is True


def test_dim_estado_tiene_siete_codigos() -> None:
    filas = filas_dim_estado()

    assert len(filas) == 7
    assert {fila["tipo"] for fila in filas} == {"VIAJE", "PAGO"}


def test_decimal_nunca_acepta_float() -> None:
    assert a_decimal("125.50") == Decimal("125.50")
    assert a_decimal(7) == Decimal(7)

    with pytest.raises(TransformError, match="float"):
        a_decimal(125.5)
