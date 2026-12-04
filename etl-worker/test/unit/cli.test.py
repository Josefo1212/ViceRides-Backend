"""T-010 / FR-015 / AC-015 / AC-017: señales, apagado y fail-fast del CLI."""

import signal
from collections.abc import Callable
from pathlib import Path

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


def test_dry_run_ignora_dw_dsn(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import psycopg

    def prohibida(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("el dry-run no debe conectar al DW")

    monkeypatch.setattr(psycopg, "connect", prohibida)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setenv("DW_DSN", "postgresql://dw:clave@host/warehouse")

    assert main(["--dry-run"]) == 0
    assert tmp_path.joinpath("output", "persona.jsonl").exists()


def test_load_sin_dsns_falla_sin_conectar(monkeypatch: pytest.MonkeyPatch) -> None:
    import psycopg

    def prohibida(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("sin DSNs no se debe conectar")

    monkeypatch.setattr(psycopg, "connect", prohibida)
    for nombre in ("NODE_ENV", "OLTP_DSN", "ATLAS_URI", "DW_DSN", "DATABASE_URL"):
        monkeypatch.delenv(nombre, raising=False)
    monkeypatch.setenv("NODE_ENV", "test")

    assert main(["--load"]) == 1


def test_load_en_produccion_permite_con_dsns(monkeypatch: pytest.MonkeyPatch) -> None:
    import sys

    capturado: dict[str, object] = {}

    class MongoFalso:
        def get_database(self, nombre: str) -> object:
            del nombre
            return type("B", (), {"get_collection": lambda self, n: object()})()

        def close(self) -> None:
            return None

    class ConexionFalsa:
        def cursor(self) -> object:
            return object()

        def close(self) -> None:
            return None

    def cargar_falso(config: object, fuentes: object, conexion: object, run_id: str) -> None:
        capturado["run_id"] = run_id
        capturado["fuentes"] = fuentes
        del config, conexion

    monkeypatch.setenv("NODE_ENV", "production")
    monkeypatch.setenv("OLTP_DSN", "postgresql://oltp:clave@host/oltp")
    monkeypatch.setenv("ATLAS_URI", "mongodb://host:27017")
    monkeypatch.setenv("DW_DSN", "postgresql://dw:clave@host/dw")
    monkeypatch.setattr("etl_worker.cli.asegurar_esquema_dw", lambda *_: None)
    monkeypatch.setattr("etl_worker.cli.conectar_oltp", lambda dsn: ConexionFalsa())
    monkeypatch.setattr("etl_worker.cli.conectar_dw", lambda dsn: ConexionFalsa())
    monkeypatch.setitem(sys.modules, "pymongo", type("M", (), {"MongoClient": lambda *a, **k: MongoFalso()})())
    monkeypatch.setattr("etl_worker.cli.cargar", cargar_falso)

    assert main(["--load"]) == 0
    assert "run_id" in capturado


def test_load_compone_fuentes_reales_y_cierra_todo(monkeypatch: pytest.MonkeyPatch) -> None:
    class CursorFalso:
        def execute(self, sql: str, params: tuple[object, ...] = ()) -> None:
            del sql, params

        def fetchall(self) -> list[dict[str, object]]:
            return []

        def fetchone(self) -> object | None:
            return (1,)

        def __enter__(self) -> "CursorFalso":
            return self

        def __exit__(self, *args: object) -> None:
            return None

    class ConexionFalsa:
        def __init__(self) -> None:
            self.cursor_falso = CursorFalso()
            self.cerrada = False
            self.autocommit = False

        def cursor(self) -> CursorFalso:
            return self.cursor_falso

        def close(self) -> None:
            self.cerrada = True

        def rollback(self) -> None:
            return None

        def __enter__(self) -> "ConexionFalsa":
            return self

        def __exit__(self, *args: object) -> None:
            return None

    class BaseFalsa:
        def get_collection(self, nombre: str) -> object:
            del nombre
            return object()

    class MongoFalso:
        def __init__(self) -> None:
            self.cerrado = False

        def get_database(self, nombre: str) -> BaseFalsa:
            del nombre
            return BaseFalsa()

        def close(self) -> None:
            self.cerrado = True

    oltp, dw, mongo = ConexionFalsa(), ConexionFalsa(), MongoFalso()
    capturado: dict[str, object] = {}

    def cargar_falso(config: object, fuentes: object, conexion: object, run_id: str) -> None:
        del config, conexion
        capturado["fuentes"] = fuentes
        capturado["run_id"] = run_id

    monkeypatch.setenv("NODE_ENV", "development")
    monkeypatch.setenv("OLTP_DSN", "postgresql://oltp:clave@host/oltp")
    monkeypatch.setenv("ATLAS_URI", "mongodb://host:27017")
    monkeypatch.setenv("DW_DSN", "postgresql://dw:clave@host/dw")
    monkeypatch.setattr("etl_worker.cli.conectar_oltp", lambda dsn: oltp)
    monkeypatch.setattr("etl_worker.cli.conectar_dw", lambda dsn: dw)
    monkeypatch.setattr("pymongo.MongoClient", lambda *args, **kwargs: mongo)
    monkeypatch.setattr("etl_worker.cli.cargar", cargar_falso)

    assert main(["--load"]) == 0
    assert oltp.cerrada and dw.cerrada and mongo.cerrado
    fuentes = capturado["fuentes"]
    assert isinstance(fuentes, dict)
    assert {"persona", "viaje", "pedidos", "comercios", "repartidores"} <= set(fuentes)
    assert fuentes["persona"]._connect() is oltp.cursor_falso  # type: ignore[attr-defined]


def test_config_fail_fast_nombra_variable(monkeypatch: pytest.MonkeyPatch) -> None:
    for nombre in ("NODE_ENV", "CHECKPOINT_PATH", "DW_DSN", "BATCH_SIZE", "LOG_LEVEL"):
        monkeypatch.delenv(nombre, raising=False)

    with pytest.raises(ConfigError, match="NODE_ENV"):
        load_config({})
