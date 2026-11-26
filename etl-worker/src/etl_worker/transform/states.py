"""Homologación de estados decidida en el ETL (Art. 8.2, Q5)."""

from etl_worker.errors import EstadoNoHomologadoError
from etl_worker.extract.base import Fila

ESTADOS: dict[str, frozenset[str]] = {
    "VIAJE": frozenset({"SOLICITADO", "EN_CURSO", "COMPLETADO", "CANCELADO"}),
    "PAGO": frozenset({"PENDIENTE", "APROBADO", "RECHAZADO"}),
}


def homologar(tipo: str, estado: str) -> str:
    """Devuelve el valor canónico 1:1 o aborta con error explícito."""
    permitidos = ESTADOS.get(tipo.upper())
    if permitidos is None:
        raise EstadoNoHomologadoError(f"tipo de estado desconocido: {tipo}")

    canonico = estado.strip().upper()
    if canonico not in permitidos:
        raise EstadoNoHomologadoError(f"estado no homologado ({tipo}): {canonico}")
    return canonico


def filas_dim_estado() -> list[Fila]:
    """Filas de `dim_estado` derivadas del único mapa autorizado."""
    return [
        {"codigo": codigo, "tipo": tipo}
        for tipo, codigos in ESTADOS.items()
        for codigo in sorted(codigos)
    ]
