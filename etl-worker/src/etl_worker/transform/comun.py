"""Utilidades de transformación sin estado de negocio."""

from etl_worker.errors import TransformError
from etl_worker.extract.base import Fila


def campo(fila: Fila, nombre: str) -> object:
    """Devuelve un campo obligatorio o lanza un error tipado sin su valor."""
    try:
        return fila[nombre]
    except KeyError:
        raise TransformError(f"campo ausente: {nombre}") from None


def entero(fila: Fila, nombre: str) -> int:
    valor = campo(fila, nombre)
    if isinstance(valor, bool) or not isinstance(valor, (int, str)):
        raise TransformError(f"entero inválido: {nombre}")
    try:
        return int(valor)
    except ValueError:
        raise TransformError(f"entero inválido: {nombre}") from None


def texto(fila: Fila, nombre: str) -> str:
    valor = campo(fila, nombre)
    if not isinstance(valor, str):
        raise TransformError(f"texto inválido: {nombre}")
    return valor


def entero_opcional(fila: Fila, nombre: str) -> int | None:
    valor = campo(fila, nombre)
    if valor is None:
        return None
    if isinstance(valor, bool) or not isinstance(valor, (int, str)):
        raise TransformError(f"entero inválido: {nombre}")
    try:
        return int(valor)
    except ValueError:
        raise TransformError(f"entero inválido: {nombre}") from None


def texto_opcional(fila: Fila, nombre: str) -> str | None:
    valor = campo(fila, nombre)
    if valor is None:
        return None
    if not isinstance(valor, str):
        raise TransformError(f"texto inválido: {nombre}")
    return valor


def bandera(fila: Fila, nombre: str) -> bool:
    valor = campo(fila, nombre)
    if not isinstance(valor, bool):
        raise TransformError(f"booleano inválido: {nombre}")
    return valor
