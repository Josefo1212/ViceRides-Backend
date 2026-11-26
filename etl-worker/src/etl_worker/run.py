"""Orquestación del ETL: extraer todo, transformar todo, persistir y avanzar."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from uuid import uuid4

from etl_worker.checkpoint import Checkpoint, CheckpointStore
from etl_worker.config import Config
from etl_worker.extract.base import Fila, Source
from etl_worker.load.base import Sink
from etl_worker.logging import Logger
from etl_worker.transform.comun import texto
from etl_worker.transform.flota import transformar_conductor, transformar_vehiculo
from etl_worker.transform.geografia import transformar_geografia, transformar_persona
from etl_worker.transform.pagos import transformar_pago
from etl_worker.transform.viajes import transformar_viaje

ORDEN: tuple[str, ...] = (
    "entidad_federal",
    "ciudad",
    "usuario_email",
    "persona",
    "zona",
    "conductor",
    "vehiculo",
    "viaje",
    "pago_viaje",
)


@dataclass(frozen=True)
class ResultadoCorrida:
    """Identificador de la corrida y filas escritas por entidad."""

    run_id: str
    totales: dict[str, int]


def correr(
    config: Config,
    sources: Mapping[str, Source],
    sink: Sink,
    checkpoints: CheckpointStore,
    entidades: Sequence[str] | None = None,
) -> ResultadoCorrida:
    """Ejecuta una corrida `dry-run` completa y atómica por entidad."""
    orden = tuple(nombre for nombre in ORDEN if entidades is None or nombre in entidades)
    run_id = uuid4().hex
    logger = Logger(run_id, nivel=config.log_level)

    extraidas: dict[str, list[Fila]] = {}
    marcas: dict[str, Checkpoint] = {}
    for nombre in orden:
        fuente = sources.get(nombre)
        if fuente is None:
            continue
        anterior = checkpoints.leer("neon", nombre)
        filas = fuente.fetch(nombre, anterior.watermark, anterior.last_id, config.batch_size)
        extraidas[nombre] = filas
        marcas[nombre] = _marca_de(filas)

    # Todo se transforma antes de escribir: un error no avanza ningún checkpoint.
    transformadas = {
        nombre: _transformar(nombre, filas, extraidas)
        for nombre, filas in extraidas.items()
    }
    for nombre, filas in transformadas.items():
        sink.write(nombre, filas, run_id)
        logger.evento(nombre, marcas[nombre].watermark, len(filas))

    for nombre, marca in marcas.items():
        if marca.watermark is not None:
            checkpoints.avanzar(
                "neon", nombre, Checkpoint(marca.watermark, marca.last_id, len(extraidas[nombre]))
            )

    return ResultadoCorrida(run_id, {nombre: len(filas) for nombre, filas in transformadas.items()})


def _marca_de(filas: Sequence[Fila]) -> Checkpoint:
    if not filas:
        return Checkpoint()
    ultima = filas[-1]
    watermark = ultima.get("updated_at")
    last_id = ultima.get("id")
    return Checkpoint(
        watermark=str(watermark) if watermark is not None else None,
        last_id=str(last_id) if last_id is not None else None,
        rows=len(filas),
    )


def _transformar(
    nombre: str, filas: Sequence[Fila], todas: Mapping[str, Sequence[Fila]]
) -> list[Fila]:
    if nombre == "persona":
        return [transformar_persona(fila) for fila in filas]
    if nombre == "zona":
        return transformar_geografia(filas, todas.get("ciudad", []))
    if nombre == "conductor":
        emails = {texto(fila, "id"): texto(fila, "email") for fila in todas.get("persona", [])}
        return [transformar_conductor(fila, emails) for fila in filas]
    if nombre == "vehiculo":
        return [transformar_vehiculo(fila) for fila in filas]
    if nombre == "viaje":
        emails = {
            texto(fila, "id"): texto(fila, "email") for fila in todas.get("usuario_email", [])
        }
        return [transformar_viaje(fila, emails) for fila in filas]
    if nombre == "pago_viaje":
        return [transformar_pago(fila) for fila in filas]
    return list(filas)
