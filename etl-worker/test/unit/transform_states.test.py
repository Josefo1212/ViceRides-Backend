"""T-006 / FR-009 / AC-008: homologación 1:1 de estados en el ETL."""

import pytest

from etl_worker.errors import EstadoNoHomologadoError
from etl_worker.transform.states import ESTADOS, homologar


@pytest.mark.parametrize(
    ("tipo", "operativo"),
    [
        ("VIAJE", "SOLICITADO"),
        ("VIAJE", "EN_CURSO"),
        ("VIAJE", "COMPLETADO"),
        ("VIAJE", "CANCELADO"),
        ("PAGO", "PENDIENTE"),
        ("PAGO", "APROBADO"),
        ("PAGO", "RECHAZADO"),
    ],
)
def test_mapeo_uno_a_uno(tipo: str, operativo: str) -> None:
    assert homologar(tipo, operativo) == operativo


def test_catalogo_no_mezcla_tipos() -> None:
    assert "PENDIENTE" not in ESTADOS["VIAJE"]
    assert "SOLICITADO" not in ESTADOS["PAGO"]
    with pytest.raises(EstadoNoHomologadoError):
        homologar("VIAJE", "PENDIENTE")


def test_estado_desconocido_aborta() -> None:
    with pytest.raises(EstadoNoHomologadoError, match="EN_REVISION"):
        homologar("VIAJE", "EN_REVISION")


def test_tipo_desconocido_aborta() -> None:
    with pytest.raises(EstadoNoHomologadoError, match="PEDIDO"):
        homologar("PEDIDO", "ACTIVO")
