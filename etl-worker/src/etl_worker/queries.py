"""Catálogo de consultas validado al arrancar (Art. 2.5 adaptado a Python).

El archivo `queries.yaml` se escribe como JSON, que es un subconjunto válido de
YAML 1.2. Así se mantiene el nombre y la forma del catálogo sin añadir una
dependencia fuera de las autorizadas en NFR-003.
"""

import re
from pathlib import Path
from typing import Literal

import orjson
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from etl_worker.errors import QueriesError

_PROHIBIDAS = ("INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP", "TRUNCATE")


class QueryDef(BaseModel):
    """Una entrada del catálogo: parámetros ordenados y SQL parametrizado."""

    model_config = ConfigDict(frozen=True)

    description: str
    params: list[str]
    sql: str
    id_type: Literal["uuid", "int", "string"]
    watermark_column: str | None = Field(default=None)


def load_queries(ruta: Path | None = None) -> dict[str, QueryDef]:
    """Lee, valida y devuelve el catálogo por nombre de entidad."""
    archivo = ruta or Path(__file__).resolve().parent.parent.parent / "queries.yaml"
    try:
        bruto = orjson.loads(archivo.read_bytes())
    except (orjson.JSONDecodeError, OSError) as exc:
        raise QueriesError(f"catálogo ilegible: {archivo.name}") from exc

    if not isinstance(bruto, dict):
        raise QueriesError("el catálogo debe ser un objeto de entidades")

    resultado: dict[str, QueryDef] = {}
    for nombre, entrada in bruto.items():
        try:
            consulta = QueryDef.model_validate(entrada)
        except ValidationError as exc:
            raise QueriesError(f"query {nombre}: definición inválida") from exc

        marcadores = [int(valor) for valor in re.findall(r"\$(\d+)", consulta.sql)]
        esperado = max(marcadores) if marcadores else 0
        if esperado != len(consulta.params):
            raise QueriesError(
                f"query {nombre}: params no coincide con el mayor $n ({esperado})"
            )
        sql = consulta.sql.upper()
        if not sql.lstrip().startswith("SELECT"):
            raise QueriesError(f"query {nombre}: solo se permiten SELECT")
        if any(re.search(rf"\b{prohibida}\b", sql) for prohibida in _PROHIBIDAS):
            raise QueriesError(f"query {nombre}: contiene DML o DDL")
        resultado[nombre] = consulta

    return resultado
