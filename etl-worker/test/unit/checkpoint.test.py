"""T-005 / FR-007 / AC-005: checkpoint atómico y reintento sin duplicados."""

from pathlib import Path

import pytest

from etl_worker.checkpoint import Checkpoint, CheckpointStore
from etl_worker.errors import CheckpointError


def test_lectura_inicial_sin_marca(tmp_path: Path) -> None:
    store = CheckpointStore(tmp_path / ".etl" / "checkpoints.json")

    punto = store.leer("neon", "persona")

    assert punto == Checkpoint(watermark=None, last_id=None, rows=0)


def test_avance_y_lectura_por_entidad(tmp_path: Path) -> None:
    store = CheckpointStore(tmp_path / "checkpoints.json")

    store.avanzar("neon", "persona", Checkpoint("2026-11-25T12:00:00+00:00", "abc", 3))
    punto = store.leer("neon", "persona")
    otra = store.leer("neon", "zona")

    assert punto.watermark == "2026-11-25T12:00:00+00:00"
    assert punto.last_id == "abc"
    assert punto.rows == 3
    assert otra == Checkpoint(watermark=None, last_id=None, rows=0)


def test_no_retrocede_la_marca(tmp_path: Path) -> None:
    store = CheckpointStore(tmp_path / "checkpoints.json")
    store.avanzar("neon", "persona", Checkpoint("2026-11-25T12:00:00+00:00", "abc", 3))

    store.avanzar("neon", "persona", Checkpoint("2026-11-25T11:00:00+00:00", "zzz", 9))

    assert store.leer("neon", "persona").watermark == "2026-11-25T12:00:00+00:00"


def test_fallo_al_reemplazar_deja_checkpoint_anterior(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    archivo = tmp_path / "checkpoints.json"
    store = CheckpointStore(archivo)
    store.avanzar("neon", "persona", Checkpoint("2026-11-25T10:00:00+00:00", "a", 1))
    original = archivo.read_bytes()

    import etl_worker.checkpoint as modulo

    def romper_replace(*_args: object) -> None:
        raise OSError("disco lleno")

    monkeypatch.setattr(modulo.os, "replace", romper_replace)
    with pytest.raises(CheckpointError, match="checkpoint"):
        store.avanzar("neon", "persona", Checkpoint("2026-11-25T12:00:00+00:00", "b", 2))

    assert archivo.read_bytes() == original


def test_json_corrupto_es_error_tipado(tmp_path: Path) -> None:
    archivo = tmp_path / "checkpoints.json"
    archivo.write_text("{no es json", encoding="utf-8")

    with pytest.raises(CheckpointError, match="checkpoint"):
        CheckpointStore(archivo).leer("neon", "persona")
