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


def asegurar_esquema_dw(conexion: Any, schema: str) -> None:
    """Aplica el DDL del DW si las tablas clave no existen.

    Idempotente: `dw_init.sql` usa `IF NOT EXISTS`. Se ejecuta fuera de la
    transacción de carga para no mezclar DDL con el lote ETL.
    """
    from pathlib import Path

    nombre = "".join(ch for ch in schema if ch.isalnum() or ch == "_") or "dw"
    anterior = conexion.autocommit
    try:
        conexion.autocommit = True
        with conexion.cursor() as cur:
            sql = (
                "SELECT 1 FROM information_schema.tables "
                "WHERE table_schema=%s AND table_name='etl_lote'"
            )
            cur.execute(sql, (nombre,))
            if cur.fetchone() is not None:
                return
            cur.execute(f"CREATE SCHEMA IF NOT EXISTS {nombre}")
            cur.execute(f"SET search_path TO {nombre}, public")

        raiz = Path(__file__).resolve().parents[3]
        candidatos = [raiz / "db" / "dw_init.sql", Path.cwd() / "db" / "dw_init.sql"]
        ddl_path = next((p for p in candidatos if p.exists()), None)
        if ddl_path is None:
            raise FileNotFoundError("No se encontró db/dw_init.sql para inicializar el DW")
        ddl = ddl_path.read_text(encoding="utf-8")
        try:
            with conexion.cursor() as cur:
                cur.execute(f"SET search_path TO {nombre}, public")
                cur.execute(ddl)
        except Exception as exc:
            if "dw_init.sql ya fue aplicado" not in str(exc):
                raise
    finally:
        try:
            conexion.rollback()
        except Exception:
            pass
        conexion.autocommit = anterior
        if not conexion.autocommit:
            try:
                conexion.rollback()
            except Exception:
                pass
