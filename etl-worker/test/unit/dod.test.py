"""T-012 / FR-016 / FR-017 / AC-001 / AC-016 / AC-017: DoD parcial de 040."""

from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]


def _leer(nombre: str) -> str:
    return (RAIZ / nombre).read_text(encoding="utf-8")


def test_readme_existe_y_documenta_el_modo_dry_run() -> None:
    readme = _leer("README.md")

    for marcador in (
        "# etl-worker",
        "dry-run",
        "python -m etl_worker --dry-run",
        "uv sync",
        "uv run pytest -q",
        "uv run ruff check .",
        "uv run mypy --strict src",
        "Neon",
        "Atlas",
        "db_delivery",
        "persona",
        "zona",
        "conductor",
        "vehiculo",
        "viaje",
        "pago_viaje",
        "OLTP_TEST_DSN",
        "ATLAS_TEST_URI",
    ):
        assert marcador in readme, f"falta {marcador} en README.md"


def test_readme_documenta_la_carga_real_y_sus_compuertas() -> None:
    readme = _leer("README.md")

    for marcador in (
        "--load",
        "ON CONFLICT",
        "una sola transacción",
        "NODE_ENV=production",
        "DATABASE_URL",
        "001_dw_star.sql",
        "db/dw_init.sql",
        "local efímero",
        "No se ejecutó ninguna carga contra Neon",
    ):
        assert marcador in readme, f"falta {marcador} en README.md"


def test_env_example_sin_credenciales_y_con_variables() -> None:
    ejemplo = _leer(".env.example")

    assert "# DW_DSN=" in ejemplo
    assert "credenciales" in ejemplo
    for nombre in ("NODE_ENV", "CHECKPOINT_PATH", "BATCH_SIZE", "LOG_LEVEL"):
        assert nombre in ejemplo


def test_gitignore_protege_artefactos_locales() -> None:
    ignorado = _leer(".gitignore")

    for patron in (".venv/", "__pycache__/", "output/", ".etl/", ".env"):
        assert patron in ignorado, f"falta {patron} en .gitignore"


def test_bitacora_registra_el_cierre_parcial() -> None:
    bitacora = (RAIZ.parent / "bitacora.md").read_text(encoding="utf-8")

    assert "T-012" in bitacora
    assert "spec 041" in bitacora
    assert "loader real" in bitacora
    assert "local efímero" in bitacora


def test_solo_el_loader_conecta_y_produccion_esta_bloqueada() -> None:
    archivos = list((RAIZ / "src").rglob("*.py"))

    menciones_dw = sorted(
        archivo.name
        for archivo in archivos
        if "DW_DSN" in archivo.read_text(encoding="utf-8")
    )
    assert menciones_dw == ["cli.py", "config.py"]

    conectan = sorted(
        archivo.name
        for archivo in archivos
        if "psycopg.connect" in archivo.read_text(encoding="utf-8")
    )
    assert conectan == ["conexiones.py"]

    cli = (RAIZ / "src" / "etl_worker" / "cli.py").read_text(encoding="utf-8")
    assert "--load" in cli
    assert "carga real exige OLTP_DSN, ATLAS_URI y DW_DSN" in cli
