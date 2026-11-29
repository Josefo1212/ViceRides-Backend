"""T-002 / FR-002 / AC-002 / AC-003 / AC-017: configuración fail-fast."""

import pytest

from etl_worker.config import ConfigError, load_config

VARIABLES = (
    "NODE_ENV",
    "SERVICE_NAME",
    "OLTP_DSN",
    "OLTP_DB",
    "ATLAS_URI",
    "ATLAS_DB",
    "DW_DSN",
    "DW_SCHEMA",
    "CHECKPOINT_PATH",
    "BATCH_SIZE",
    "LOG_LEVEL",
)


def _limpiar(monkeypatch: pytest.MonkeyPatch) -> None:
    for variable in VARIABLES:
        monkeypatch.delenv(variable, raising=False)


def test_variable_ausente_se_nombra_sin_imprimir_valor(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _limpiar(monkeypatch)
    secreto = "postgresql://usuario:clave-super-secreta@host/db"

    with pytest.raises(ConfigError) as exc:
        load_config({"NODE_ENV": "", "OLTP_DSN": secreto})

    mensaje = str(exc.value)
    assert "NODE_ENV" in mensaje
    assert "clave-super-secreta" not in mensaje
    assert secreto not in mensaje


def test_dry_run_no_exige_dsn(monkeypatch: pytest.MonkeyPatch) -> None:
    _limpiar(monkeypatch)
    config = load_config({"NODE_ENV": "test"})

    assert config.dry_run is True
    assert config.service_name == "etl-worker"
    assert config.dw_schema == "public"
    assert config.batch_size == 500
    assert config.checkpoint_path.endswith("checkpoints.json")


def test_dw_dsn_se_acepta_sin_imprimir_valor(monkeypatch: pytest.MonkeyPatch) -> None:
    _limpiar(monkeypatch)
    dsn = "postgresql://dw:clave@host-dw/warehouse"

    config = load_config({"NODE_ENV": "test", "DW_DSN": dsn})

    assert config.dw_dsn == dsn
    assert "clave" not in str(config)
    assert "host-dw" not in str(config)


def test_database_url_es_alias_legado_del_dw(monkeypatch: pytest.MonkeyPatch) -> None:
    _limpiar(monkeypatch)
    url = "postgresql://dw:clave@host-dw/warehouse"

    config = load_config({"NODE_ENV": "test", "DATABASE_URL": url})

    assert config.dw_dsn == url


def test_batch_size_invalido_se_nombra(monkeypatch: pytest.MonkeyPatch) -> None:
    _limpiar(monkeypatch)

    with pytest.raises(ConfigError, match="BATCH_SIZE"):
        load_config({"NODE_ENV": "test", "BATCH_SIZE": "0"})


def test_entorno_puede_venir_de_mapping() -> None:
    config = load_config({"NODE_ENV": "test", "LOG_LEVEL": "debug"})
    assert config.node_env == "test"
    assert config.log_level == "debug"
