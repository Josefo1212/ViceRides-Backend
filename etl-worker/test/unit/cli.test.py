"""T-010 / FR-015 / AC-015 / AC-017: señales, apagado y fail-fast del CLI."""

import signal
from collections.abc import Callable

import pytest

from etl_worker.cli import main
from etl_worker.config import load_config
from etl_worker.errors import ConfigError
from etl_worker.shutdown import Apagado, instalar_apagado


class CerradorFalso:
    def __init__(self) -> None:
        self.llamadas = 0

    def cerrar(self) -> None:
        self.llamadas += 1


def test_apagado_cierra_una_sola_vez() -> None:
    primero = CerradorFalso()
    segundo = CerradorFalso()

    apagado = Apagado(primero.cerrar, segundo.cerrar)

    assert apagado() == 0
    assert apagado() == 0
    assert primero.llamadas == 1
    assert segundo.llamadas == 1


def test_instalar_apagado_registra_sigterm(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    registrados: dict[int, Callable[[int, object], None]] = {}

    def falso_signal(senario: int, manejador: Callable[[int, object], None]) -> None:
        registrados[senario] = manejador

    monkeypatch.setattr(signal, "signal", falso_signal)
    cerrador = CerradorFalso()

    instalar_apagado(Apagado(cerrador.cerrar))

    with pytest.raises(SystemExit) as salida:
        registrados[signal.SIGTERM](signal.SIGTERM, None)
    assert salida.value.code == 0
    assert cerrador.llamadas == 1


def test_dw_dsn_aborta_sin_conectar(monkeypatch: pytest.MonkeyPatch) -> None:
    import psycopg

    def prohibida(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("no se debe conectar al DW")

    monkeypatch.setattr(psycopg, "connect", prohibida)
    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setenv("DW_DSN", "postgresql://dw:clave@host/warehouse")

    assert main(["--dry-run"]) == 1


def test_config_fail_fast_nombra_variable(monkeypatch: pytest.MonkeyPatch) -> None:
    for nombre in ("NODE_ENV", "CHECKPOINT_PATH", "DW_DSN", "BATCH_SIZE", "LOG_LEVEL"):
        monkeypatch.delenv(nombre, raising=False)

    with pytest.raises(ConfigError, match="NODE_ENV"):
        load_config({})
