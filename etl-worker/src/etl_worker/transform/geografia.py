"""Dimensiones de geografía y persona (Art. 2.2, 2.4)."""

from collections.abc import Sequence

from etl_worker.errors import TransformError
from etl_worker.extract.base import Fila
from etl_worker.transform.comun import bandera, campo, entero, texto
from etl_worker.transform.persona import normalizar_email


def transformar_persona(fila: Fila) -> Fila:
    """Construye `dim_persona` con `email` como llave natural."""
    return {
        "email": normalizar_email(texto(fila, "email")),
        "persona_id": texto(fila, "id"),
        "ciudad_id": entero(fila, "ciudad_id"),
        "nombres": texto(fila, "nombres"),
        "apellidos": texto(fila, "apellidos"),
        "updated_at": campo(fila, "updated_at"),
    }


def transformar_geografia(zonas: Sequence[Fila], ciudades: Sequence[Fila]) -> list[Fila]:
    """Combina zona + ciudad + entidad; conserva la baja lógica como atributo."""
    por_ciudad: dict[int, Fila] = {}
    for ciudad_fila in ciudades:
        por_ciudad[entero(ciudad_fila, "id")] = ciudad_fila

    resultado: list[Fila] = []
    for zona in zonas:
        ciudad_id = entero(zona, "ciudad_id")
        ciudad = por_ciudad.get(ciudad_id)
        if ciudad is None:
            raise TransformError("ciudad ausente para zona")

        resultado.append(
            {
                "zona_id": entero(zona, "id"),
                "ciudad_id": ciudad_id,
                "entidad_federal_id": entero(ciudad, "entidad_federal_id"),
                "zona_nombre": texto(zona, "nombre"),
                "ciudad_nombre": texto(ciudad, "nombre"),
                "entidad_federal_nombre": texto(ciudad, "entidad_federal_nombre"),
                "activo": bandera(zona, "activo"),
                "updated_at": campo(zona, "updated_at"),
            }
        )
    return resultado
