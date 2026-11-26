"""Llave natural de persona: `email` en minúsculas (Art. 2.2)."""

from etl_worker.errors import TransformError


def normalizar_email(valor: str) -> str:
    """Normaliza y valida la llave de cruce sin revelarla en errores."""
    correo = valor.strip().lower()
    if correo.count("@") != 1:
        raise TransformError("email inválido")
    local, dominio = correo.split("@", 1)
    if not local or not dominio or "." not in dominio:
        raise TransformError("email inválido")
    return correo
