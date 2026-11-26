"""T-009 / FR-005 / AC-003 / AC-007 / AC-017: salida JSONL sin I/O externa."""

from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from uuid import UUID

from etl_worker.load.dry_run import DryRunSink


def test_jsonl_serializa_decimal_fecha_y_uuid(tmp_path: Path) -> None:
    sink = DryRunSink(tmp_path)

    destino = sink.write(
        "fact_viaje",
        [
            {
                "viaje_id": UUID("12345678-1234-5678-1234-567812345678"),
                "monto_total": Decimal("15.00"),
                "fecha": datetime(2026, 11, 25, 12, 0, tzinfo=UTC),
                "activo": None,
            }
        ],
        "run-1",
    )

    contenido = destino.read_text(encoding="utf-8")
    assert '"monto_total":"15.00"' in contenido
    assert '"viaje_id":"12345678-1234-5678-1234-567812345678"' in contenido
    assert "2026-11-25T12:00:00+00:00" in contenido
    assert '"activo":null' in contenido
    assert not list(tmp_path.glob("*.tmp"))


def test_lote_vacio_escribe_archivo_vacio(tmp_path: Path) -> None:
    destino = DryRunSink(tmp_path).write("persona", [], "run-2")

    assert destino.read_bytes() == b""


def test_escritura_es_atomica(tmp_path: Path) -> None:
    sink = DryRunSink(tmp_path)

    sink.write("persona", [{"email": "a@example.com"}], "run-3")
    sink.write("persona", [{"email": "b@example.com"}], "run-4")

    assert tmp_path.joinpath("persona.jsonl").read_text(encoding="utf-8").count("\n") == 1
