"""Montos como `Decimal`: nunca `float` (Art. 2.3, FR-010)."""

from decimal import Decimal, InvalidOperation

from etl_worker.errors import TransformError


def a_decimal(valor: object) -> Decimal:
    """Convierte NUMERIC/Decimal128 a `Decimal`, rechazando floats."""
    if isinstance(valor, bool):
        raise TransformError("monto booleano no permitido")
    if isinstance(valor, Decimal):
        return valor
    if isinstance(valor, int):
        return Decimal(valor)
    if isinstance(valor, float):
        raise TransformError("monto float no permitido")
    if isinstance(valor, str):
        try:
            return Decimal(valor)
        except InvalidOperation:
            raise TransformError("monto inválido") from None
    raise TransformError("monto no convertible")


def a_decimal_opcional(valor: object) -> Decimal | None:
    if valor is None:
        return None
    return a_decimal(valor)


def serializar_decimal(valor: Decimal) -> str:
    """Representación estable para JSONL: cadena, nunca número binario."""
    return str(valor)
