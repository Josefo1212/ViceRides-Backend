"""Apagado ordenado ante `SIGINT`/`SIGTERM` (FR-015, AC-015)."""

import signal
from collections.abc import Callable

Cerrador = Callable[[], None]


class Apagado:
    """Cierra cada recurso una sola vez, aunque lleguen varias señales."""

    def __init__(self, *cerradores: Cerrador) -> None:
        self._cerradores: tuple[Cerrador, ...] = cerradores
        self._cerrado = False

    def __call__(self) -> int:
        if self._cerrado:
            return 0
        self._cerrado = True
        for cerrar in self._cerradores:
            cerrar()
        return 0


def instalar_apagado(apagado: Apagado) -> Apagado:
    """Registra el manejador de señales y devuelve el apagado instalado."""

    def manejador(senario: int, marco: object) -> None:
        del senario, marco
        apagado()
        raise SystemExit(0)

    signal.signal(signal.SIGINT, manejador)
    signal.signal(signal.SIGTERM, manejador)
    return apagado
