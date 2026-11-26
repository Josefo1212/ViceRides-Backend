"""T-001 / FR-001 / AC-001: el proyecto Python debe ser autónomo y verificable."""

from pathlib import Path

import etl_worker

ROOT = Path(__file__).resolve().parents[2]


def test_paquete_importable() -> None:
    assert etl_worker.__name__ == "etl_worker"


def test_pyproject_configura_herramientas() -> None:
    pyproject = ROOT / "pyproject.toml"
    assert pyproject.is_file(), "falta pyproject.toml (FR-001)"
    contenido = pyproject.read_text(encoding="utf-8")
    for marcador in (
        "requires-python",
        "[tool.pytest.ini_options]",
        "[tool.ruff",
        "[tool.mypy]",
    ):
        assert marcador in contenido, f"falta {marcador} en pyproject.toml (AC-001)"
