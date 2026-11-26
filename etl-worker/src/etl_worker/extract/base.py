"""Interfaces de extracción: sin I/O en la lógica de negocio (NFR-004)."""

from typing import Protocol

type Fila = dict[str, object]


class Cursor(Protocol):
    """Mínimo cursor que necesita el extractor Neon; lo implementa psycopg."""

    def execute(self, sql: str, params: tuple[object, ...]) -> None: ...

    def fetchall(self) -> list[Fila]: ...


class Source(Protocol):
    """Fuente incremental con marca de agua y orden estable."""

    def fetch(
        self,
        entity: str,
        watermark: str | None,
        last_id: str | None,
        limit: int,
    ) -> list[Fila]: ...
