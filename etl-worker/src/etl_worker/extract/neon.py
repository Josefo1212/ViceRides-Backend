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

        valores: dict[str, object]
        if consulta.watermark_column is None:
            valores = {"limit": limit}
        elif watermark is None:
            valores = {"watermark": None, "last_id": None, "limit": limit}
        else:
            valores = {
                "watermark": watermark,
                "last_id": self._id_tipado(entity, consulta, last_id),
                "limit": limit,
            }

        # El catálogo usa $n (convención del proyecto); psycopg exige %s.
        # Un mismo $n puede repetirse (p.ej. watermark en WHERE); expandimos por placeholder.
        parametros: list[object] = []
        def _repl(match: re.Match[str]) -> str:
            idx = int(match.group(0)[1:]) - 1
            if idx < 0 or idx >= len(consulta.params):
                raise ExtraccionError(f"placeholder inválido en {entity}: {match.group(0)}")
            parametros.append(valores[consulta.params[idx]])
            return "%s"

        sql = re.sub(r"\$\d+", _repl, consulta.sql)
        cursor = self._connect()
        cursor.execute(sql, tuple(parametros))
        return cursor.fetchall()

    @staticmethod
    def _id_tipado(entity: str, consulta: QueryDef, last_id: str | None) -> object:
        if last_id is None:
            return None
        if consulta.id_type == "int":
            if not last_id.isdigit():
                raise ExtraccionError(f"id inválido para {entity}: se esperaba entero")
            return int(last_id)
        return str(last_id)
