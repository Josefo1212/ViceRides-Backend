"""Homologación de estados decidida en el ETL (Art. 8.2, Q5)."""

from etl_worker.errors import EstadoNoHomologadoError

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
