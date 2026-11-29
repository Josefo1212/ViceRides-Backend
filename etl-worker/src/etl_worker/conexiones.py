"""Fábricas de conexión: único lugar del código que abre sockets (NFR-004).

El orquestador y el loader reciben estas fábricas inyectadas, así las pruebas
pueden sustituirlas por dobles sin conexión. Ninguna fábrica se invoca en
`dry-run`.
"""

from typing import Any

import psycopg
from psycopg.rows import dict_row


def conectar_oltp(dsn: str) -> Any:
    """Conexión de solo lectura a Postgres; las filas salen como diccionarios."""
    return psycopg.connect(dsn, row_factory=dict_row)


def conectar_dw(dsn: str) -> Any:
    """Conexión al DW con transacción explícita (autocommit desactivado)."""
    return psycopg.connect(dsn, autocommit=False)
