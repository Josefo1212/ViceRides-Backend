"""Hechos de viaje con estado homologado y montos `Decimal`."""

from collections.abc import Mapping

from etl_worker.errors import TransformError
from etl_worker.extract.base import Fila
from etl_worker.transform.comun import (
    campo,
    entero,
    entero_opcional,
    texto,
    texto_opcional,
)
from etl_worker.transform.decimales import a_decimal
from etl_worker.transform.persona import normalizar_email
from etl_worker.transform.states import homologar


def transformar_viaje(fila: Fila, emails_por_usuario: Mapping[str, str]) -> Fila:
    """Construye `fact_viaje`; el email del pasajero viene de `usuario_email`."""
    usuario_id = texto(fila, "pasajero_usuario_id")
    email = emails_por_usuario.get(usuario_id)
    if email is None:
        raise TransformError("usuario ausente para viaje")

    return {
        "viaje_id": texto(fila, "id"),
        "pasajero_email": normalizar_email(email),
        "conductor_id": texto_opcional(fila, "conductor_id"),
        "origen_zona_id": entero(fila, "origen_zona_id"),
        "destino_zona_id": entero(fila, "destino_zona_id"),
        "estado_codigo": homologar("VIAJE", texto(fila, "estado")),
        "categoria_viaje": texto(fila, "categoria_viaje"),
        "moneda": texto(fila, "moneda"),
        "distancia_km": a_decimal(campo(fila, "distancia_km")),
        "tarifa_base": a_decimal(campo(fila, "tarifa_base")),
        "multiplicador_demanda": a_decimal(campo(fila, "multiplicador_demanda")),
        "monto_total": a_decimal(campo(fila, "monto_total")),
        "cancelado_por": texto_opcional(fila, "cancelado_por"),
        "calificacion_viaje": entero_opcional(fila, "calificacion_viaje"),
        "fecha_solicitud": campo(fila, "fecha_solicitud"),
        "fecha_asignacion": campo(fila, "fecha_asignacion"),
        "fecha_inicio": campo(fila, "fecha_inicio"),
        "fecha_fin": campo(fila, "fecha_fin"),
        "fecha_cancelacion": campo(fila, "fecha_cancelacion"),
        "updated_at": campo(fila, "updated_at"),
    }
