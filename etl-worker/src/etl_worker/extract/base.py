"""Interfaces de extracción: sin I/O en la lógica de negocio (NFR-004)."""

from typing import Any, Protocol

# Los documentos (BSON y filas psycopg) son dinámicos: cada fuente decide el
# tipo de cada campo. `object` obligaría a castear cada acceso sin aportar
# seguridad real, así que la frontera de confianza son las transformaciones.
type Fila = dict[str, Any]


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
