"""Hechos de pago con estado homologado y montos `Decimal`."""

from etl_worker.extract.base import Fila
from etl_worker.transform.comun import campo, texto
from etl_worker.transform.decimales import a_decimal, a_decimal_opcional
from etl_worker.transform.states import homologar


def transformar_pago(fila: Fila) -> Fila:
    """Construye `fact_pago`; `referencia` y `tasa_cambio` pueden ser NULL."""
    return {
        "pago_id": texto(fila, "id"),
        "viaje_id": texto(fila, "viaje_id"),
        "estado_codigo": homologar("PAGO", texto(fila, "estado_pago")),
        "metodo_pago": texto(fila, "metodo_pago"),
        "moneda": texto(fila, "moneda"),
        "tasa_cambio": a_decimal_opcional(campo(fila, "tasa_cambio")),
        "referencia": campo(fila, "referencia"),
        "monto_pagado": a_decimal(campo(fila, "monto_pagado")),
        "fecha_pago": campo(fila, "fecha_pago"),
        "created_at": campo(fila, "created_at"),
        "updated_at": campo(fila, "updated_at"),
    }
