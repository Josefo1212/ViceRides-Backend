"""T-010 / FR-014 / AC-014: logs JSON sin secretos ni PII."""

import json

import pytest

from etl_worker.logging import Logger


def test_evento_es_json_con_campos_obligatorios(capsys: pytest.CaptureFixture[str]) -> None:
    logger = Logger("run-1", nivel="info")

    logger.evento("persona", "2026-11-25T12:00:00+00:00", 3)

    salida = capsys.readouterr().out
    registro = json.loads(salida.strip())
    assert registro["runId"] == "run-1"
    assert registro["entity"] == "persona"
    assert registro["watermark"] == "2026-11-25T12:00:00+00:00"
    assert registro["rows"] == 3
    assert registro["mode"] == "dry-run"


def test_redaccion_de_uris_y_correos(capsys: pytest.CaptureFixture[str]) -> None:
    logger = Logger("run-2", nivel="info")

    logger.evento(
        "persona@example.com",
        "postgresql://usuario:clave-super-secreta@host:5432/db",
        1,
    )

    salida = capsys.readouterr().out
    for secreto in (
        "persona@example.com",
        "clave-super-secreta",
        "postgresql://",
        "host:5432",
    ):
        assert secreto not in salida
    assert "[REDACTADO]" in salida


def test_nivel_filtra_eventos(capsys: pytest.CaptureFixture[str]) -> None:
    logger = Logger("run-3", nivel="warning")

    logger.evento("persona", None, 1, nivel="info")

    assert capsys.readouterr().out == ""
