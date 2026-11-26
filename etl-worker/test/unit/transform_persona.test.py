"""T-006 / FR-011 / AC-006: email en minúsculas como llave natural."""

import pytest

from etl_worker.errors import TransformError
from etl_worker.transform.persona import normalizar_email


def test_email_se_normaliza() -> None:
    assert normalizar_email("  Usuario.Ejemplo@Example.COM ") == "usuario.ejemplo@example.com"


def test_email_ya_normalizado_es_idempotente() -> None:
    correo = "usuario@example.com"
    assert normalizar_email(correo) == correo


@pytest.mark.parametrize("correo", ["", "   ", "sin-arroba", "@dominio.com", "usuario@"])
def test_email_invalido_aborta_sin_imprimirlo(correo: str) -> None:
    with pytest.raises(TransformError) as exc:
        normalizar_email(correo)

    mensaje = str(exc.value)
    assert "email" in mensaje
    if correo.strip():
        assert correo.strip() not in mensaje
