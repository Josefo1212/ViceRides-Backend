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


def test_readme_marca_lo_que_esta_pendiente_del_dw() -> None:
    readme = _leer("README.md")

    assert readme.count("[DW-PENDIENTE]") >= 3
    for marcador in ("AC-012", "AC-013", "carga real", "001_dw_star.sql", "no se aplica"):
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
    assert "[DW-PENDIENTE]" in bitacora


def test_produccion_no_conecta_al_dw() -> None:
    archivos = list((RAIZ / "src").rglob("*.py"))

    menciones_dw = [
        archivo.name
        for archivo in archivos
        if "DW_DSN" in archivo.read_text(encoding="utf-8")
    ]
    assert menciones_dw == ["config.py"]

    for archivo in archivos:
        codigo = archivo.read_text(encoding="utf-8")
        assert "psycopg.connect" not in codigo
        assert "001_dw_star" not in codigo
