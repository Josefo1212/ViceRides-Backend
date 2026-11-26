"""Dimensiones de conductor y vehículo; sin borrado físico (Art. 2.4)."""

from collections.abc import Mapping

from etl_worker.errors import TransformError
from etl_worker.extract.base import Fila
from etl_worker.transform.comun import bandera, campo, entero, texto
from etl_worker.transform.decimales import a_decimal
from etl_worker.transform.persona import normalizar_email


def transformar_conductor(fila: Fila, emails: Mapping[str, str]) -> Fila:
    """`dim_conductor` con el email normalizado de su persona."""
    persona_id = texto(fila, "persona_id")
    email = emails.get(persona_id)
    if email is None:
        raise TransformError("persona ausente para conductor")

    return {
        "conductor_id": texto(fila, "id"),
        "email": normalizar_email(email),
        "licencia": texto(fila, "licencia"),
        "disponible": bandera(fila, "disponible"),
        "activo": bandera(fila, "activo"),
        "calificacion_promedio": a_decimal(campo(fila, "calificacion_promedio")),
        "updated_at": campo(fila, "updated_at"),
    }


def transformar_vehiculo(fila: Fila) -> Fila:
    """`dim_vehiculo` con el enum convertido a texto y baja lógica."""
    return {
        "vehiculo_id": texto(fila, "id"),
        "conductor_id": texto(fila, "conductor_id"),
        "placa": texto(fila, "placa"),
        "marca": texto(fila, "marca"),
        "modelo": texto(fila, "modelo"),
        "anio": entero(fila, "anio"),
        "tipo_vehiculo": texto(fila, "tipo_vehiculo"),
        "activo": bandera(fila, "activo"),
        "updated_at": campo(fila, "updated_at"),
    }
