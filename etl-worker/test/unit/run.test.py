"""T-009 / AC-004 / AC-005 / AC-007 / AC-017: orquestación del dry-run."""

from pathlib import Path
from typing import Any

import pytest

from etl_worker.checkpoint import CheckpointStore
from etl_worker.cli import main, parse_args
from etl_worker.config import load_config
from etl_worker.errors import EstadoNoHomologadoError
from etl_worker.extract.base import Fila, Source
from etl_worker.run import correr

MARCA = "2026-11-25T12:00:00+00:00"


class FuenteFalsa:
    def __init__(self, filas: list[Fila]) -> None:
        self.filas = filas
        self.llamadas: list[tuple[str | None, str | None, int]] = []

    def fetch(
        self,
        entity: str,
        watermark: str | None,
        last_id: str | None,
        limit: int,
    ) -> list[Fila]:
        self.llamadas.append((watermark, last_id, limit))
        return self.filas


class SumideroFalso:
    def __init__(self) -> None:
        self.escritos: dict[str, list[Fila]] = {}

    def write(self, entity: str, filas: list[Fila], run_id: str) -> Path:
        self.escritos[entity] = list(filas)
        return Path("output") / f"{entity}.jsonl"


def _fuentes(**cambios: list[Fila]) -> dict[str, Source]:
    base: dict[str, list[Fila]] = {
        "entidad_federal": [{"id": 1, "nombre": "Miranda"}],
        "ciudad": [
            {
                "id": 10,
                "entidad_federal_id": 1,
                "nombre": "Caracas",
                "entidad_federal_nombre": "Miranda",
            }
        ],
        "usuario_email": [{"id": "usr-1", "email": "Pasajero@Example.COM", "updated_at": MARCA}],
        "persona": [
            {
                "id": "uuid-1",
                "email": "Conductor@Example.COM",
                "nombres": "Ana",
                "apellidos": "Pérez",
                "ciudad_id": 10,
                "updated_at": MARCA,
            }
        ],
        "zona": [
            {"id": 1, "ciudad_id": 10, "nombre": "Centro", "activo": True, "updated_at": MARCA}
        ],
        "conductor": [
            {
                "id": "cond-1",
                "persona_id": "uuid-1",
                "licencia": "L1",
                "disponible": True,
                "activo": True,
                "calificacion_promedio": "4.75",
                "updated_at": MARCA,
            }
        ],
        "vehiculo": [
            {
                "id": "veh-1",
                "conductor_id": "cond-1",
                "marca": "Toyota",
                "modelo": "Corolla",
                "anio": 2020,
                "placa": "ABC123",
                "color": "rojo",
                "tipo_vehiculo": "CARRO",
                "activo": True,
                "updated_at": MARCA,
            }
        ],
        "viaje": [
            {
                "id": "viaje-1",
                "pasajero_usuario_id": "usr-1",
                "conductor_id": "cond-1",
                "origen_zona_id": 1,
                "destino_zona_id": 2,
                "categoria_viaje": "ESTANDAR",
                "moneda": "USD",
                "distancia_km": "12.50",
                "tarifa_base": "5.00",
                "multiplicador_demanda": "1.20",
                "monto_total": "15.00",
                "estado": "COMPLETADO",
                "cancelado_por": None,
                "calificacion_viaje": None,
                "fecha_solicitud": MARCA,
                "fecha_asignacion": None,
                "fecha_inicio": None,
                "fecha_fin": None,
                "fecha_cancelacion": None,
                "updated_at": MARCA,
            }
        ],
        "pago_viaje": [
            {
                "id": "pago-1",
                "viaje_id": "viaje-1",
                "metodo_pago": "ZELLE",
                "moneda": "USD",
                "tasa_cambio": None,
                "referencia": None,
                "monto_pagado": "15.00",
                "estado_pago": "APROBADO",
                "fecha_pago": MARCA,
                "created_at": MARCA,
                "updated_at": MARCA,
            }
        ],
    }
    base.update(cambios)
    return {nombre: FuenteFalsa(filas) for nombre, filas in base.items()}  # type: ignore[return-value]


def test_cli_por_defecto_es_dry_run() -> None:
    assert parse_args([]).dry_run is True
    assert parse_args([]).entity is None
    assert parse_args(["--entity", "persona"]).entity == "persona"


def test_main_dry_run_sin_fuentes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("NODE_ENV", "test")

    assert main(["--dry-run", "--entity", "persona"]) == 0
    assert tmp_path.joinpath("output", "persona.jsonl").exists()


def test_corrida_escribe_todas_las_entidades(tmp_path: Path) -> None:
    fuentes = _fuentes()
    sumidero = SumideroFalso()
    checkpoints = CheckpointStore(tmp_path / "checkpoints.json")

    resultado = correr(load_config({"NODE_ENV": "test"}), fuentes, sumidero, checkpoints)  # type: ignore[arg-type]

    assert len(resultado.run_id) > 0
    assert len(sumidero.escritos) == 9
    assert sumidero.escritos["persona"][0]["email"] == "conductor@example.com"
    assert checkpoints.leer("neon", "persona").watermark == MARCA
    assert checkpoints.leer("neon", "persona").last_id == "uuid-1"


def test_segunda_corrida_usa_la_marca(tmp_path: Path) -> None:
    fuentes = _fuentes()
    sumidero = SumideroFalso()
    checkpoints = CheckpointStore(tmp_path / "checkpoints.json")
    config = load_config({"NODE_ENV": "test"})

    correr(config, fuentes, sumidero, checkpoints)  # type: ignore[arg-type]
    correr(config, fuentes, sumidero, checkpoints)  # type: ignore[arg-type]

    persona: Any = fuentes["persona"]
    assert persona.llamadas[0][0] is None
    assert persona.llamadas[1][0] == MARCA
    assert persona.llamadas[1][1] == "uuid-1"


def test_fallo_de_transformacion_no_avanza_ni_escribe(tmp_path: Path) -> None:
    viaje = _fuentes()["viaje"]
    viaje_falso: Any = viaje
    viaje_falso.filas = [{**viaje_falso.filas[0], "estado": "EN_REVISION"}]
    fuentes = _fuentes(viaje=viaje_falso.filas)
    sumidero = SumideroFalso()
    archivo = tmp_path / "checkpoints.json"
    checkpoints = CheckpointStore(archivo)

    with pytest.raises(EstadoNoHomologadoError):
        correr(load_config({"NODE_ENV": "test"}), fuentes, sumidero, checkpoints)  # type: ignore[arg-type]

    assert sumidero.escritos == {}
    assert not archivo.exists()


def test_no_hay_conexion_al_dw(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import psycopg

    def prohibida(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("el dry-run no debe conectar al DW")

    monkeypatch.setattr(psycopg, "connect", prohibida)

    correr(
        load_config({"NODE_ENV": "test"}),
        _fuentes(),  # type: ignore[arg-type]
        SumideroFalso(),
        CheckpointStore(tmp_path / "checkpoints.json"),
    )
