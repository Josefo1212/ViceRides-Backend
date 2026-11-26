"""T-008 / FR-008 / FR-009 / FR-010 / AC-007 / AC-008: hechos de viaje y pago."""

from decimal import Decimal

import pytest

from etl_worker.errors import EstadoNoHomologadoError, TransformError
from etl_worker.transform.pagos import transformar_pago
from etl_worker.transform.viajes import transformar_viaje

VIAJE = {
    "id": "viaje-1",
    "pasajero_usuario_id": "usr-1",
    "conductor_id": None,
    "origen_zona_id": 1,
    "destino_zona_id": 2,
    "categoria_viaje": "ESTANDAR",
    "moneda": "USD",
    "distancia_km": "12.50",
    "tarifa_base": "5.00",
    "multiplicador_demanda": "1.20",
    "monto_total": "15.00",
    "estado": "COMPLETADO",
    "cancelado_por": None,
    "calificacion_viaje": 5,
    "fecha_solicitud": "2026-11-25T10:00:00+00:00",
    "fecha_asignacion": None,
    "fecha_inicio": None,
    "fecha_fin": None,
    "fecha_cancelacion": None,
    "updated_at": "2026-11-25T12:00:00+00:00",
}


def test_fact_viaje_con_llaves_y_decimales() -> None:
    hecho = transformar_viaje(VIAJE, {"usr-1": "Pasajero@Example.COM"})

    assert hecho["viaje_id"] == "viaje-1"
    assert hecho["pasajero_email"] == "pasajero@example.com"
    assert hecho["conductor_id"] is None
    assert hecho["estado_codigo"] == "COMPLETADO"
    assert hecho["monto_total"] == Decimal("15.00")
    assert hecho["distancia_km"] == Decimal("12.50")


def test_fact_viaje_sin_usuario_aborta() -> None:
    with pytest.raises(TransformError, match="usuario"):
        transformar_viaje(VIAJE, {})


def test_fact_viaje_rechaza_float_y_estado_desconocido() -> None:
    with pytest.raises(TransformError, match="float"):
        transformar_viaje({**VIAJE, "monto_total": 15.0}, {"usr-1": "a@b.com"})

    with pytest.raises(EstadoNoHomologadoError):
        transformar_viaje({**VIAJE, "estado": "EN_REVISION"}, {"usr-1": "a@b.com"})


def test_fact_pago_con_tasa_y_estado_homologado() -> None:
    pago = {
        "id": "pago-1",
        "viaje_id": "viaje-1",
        "metodo_pago": "ZELLE",
        "moneda": "USD",
        "tasa_cambio": "1.0000",
        "referencia": "ref-1",
        "monto_pagado": "15.00",
        "estado_pago": "APROBADO",
        "fecha_pago": "2026-11-25T11:00:00+00:00",
        "created_at": "2026-11-25T11:00:00+00:00",
        "updated_at": "2026-11-25T12:00:00+00:00",
    }

    hecho = transformar_pago(pago)

    assert hecho["pago_id"] == "pago-1"
    assert hecho["viaje_id"] == "viaje-1"
    assert hecho["estado_codigo"] == "APROBADO"
    assert hecho["monto_pagado"] == Decimal("15.00")
    assert hecho["tasa_cambio"] == Decimal("1.0000")


def test_fact_pago_sin_tasa_es_none() -> None:
    pago = {
        "id": "pago-2",
        "viaje_id": "viaje-1",
        "metodo_pago": "EFECTIVO",
        "moneda": "USD",
        "tasa_cambio": None,
        "referencia": None,
        "monto_pagado": "9.00",
        "estado_pago": "PENDIENTE",
        "fecha_pago": "2026-11-25T11:00:00+00:00",
        "created_at": "2026-11-25T11:00:00+00:00",
        "updated_at": "2026-11-25T12:00:00+00:00",
    }

    assert transformar_pago(pago)["tasa_cambio"] is None
