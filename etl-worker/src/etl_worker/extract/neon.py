"""Extractor Neon: solo SELECT parametrizados del catálogo (FR-003)."""

import re
from collections.abc import Callable, Mapping

from etl_worker.errors import ExtraccionError
from etl_worker.extract.base import Cursor, Fila
from etl_worker.queries import QueryDef


class NeonSource:
    """Ejecuta las queries del catálogo con parámetros por posición."""

    def __init__(
        self,
        connect: Callable[[], Cursor],
        queries: Mapping[str, QueryDef],
    ) -> None:
        self._connect = connect
        self._queries = queries

    def fetch(
        self,
        entity: str,
        watermark: str | None,
        last_id: str | None,
        limit: int,
    ) -> list[Fila]:
        consulta = self._queries.get(entity)
        if consulta is None:
            raise ExtraccionError(f"entidad desconocida: {entity}")
        if limit <= 0:
            raise ExtraccionError(f"limit inválido para {entity}")

        parametros: tuple[object, ...]
        if consulta.watermark_column is None:
            parametros = (limit,)
        elif watermark is None:
            parametros = (None, None, limit)
        else:
            parametros = (watermark, self._id_tipado(entity, consulta, last_id), limit)

        # El catálogo usa $n (convención del proyecto); psycopg exige %s.
        sql = re.sub(r"\$\d+", "%s", consulta.sql)
        cursor = self._connect()
        cursor.execute(sql, parametros)
        return cursor.fetchall()

    @staticmethod
    def _id_tipado(entity: str, consulta: QueryDef, last_id: str | None) -> object:
        if last_id is None:
            return None
        if consulta.id_type == "int":
            if not last_id.isdigit():
                raise ExtraccionError(f"id inválido para {entity}: se esperaba entero")
            return int(last_id)
        return last_id
