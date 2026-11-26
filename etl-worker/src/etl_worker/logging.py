"""Logs JSON por línea, sin secretos ni PII (FR-014, AC-014)."""

import re
from datetime import UTC, datetime

import orjson

_NIVELES = {"debug": 10, "info": 20, "warning": 30, "error": 40}
_SECRETOS = (
    re.compile(r"[A-Za-z][A-Za-z0-9+.\-]*://[^\s]+"),
    re.compile(r"\b[\w.+\-]+@[\w.\-]+\.[A-Za-z]{2,}\b"),
    re.compile(r"(?i)\b(password|passwd|pwd|secret|token|clave)\b\s*[=:]\s*[^\s,;]+"),
)
REDACTADO = "[REDACTADO]"


class Logger:
    """Emite eventos por entidad con campos fijos y valores redactados."""

    def __init__(self, run_id: str, nivel: str = "info") -> None:
        self._run_id = run_id
        self._umbral = _NIVELES.get(nivel, 20)

    def evento(
        self,
        entity: str,
        watermark: str | None,
        rows: int,
        *,
        nivel: str = "info",
    ) -> None:
        """Escribe un registro JSON; nunca incluye DSNs ni correos completos."""
        if _NIVELES.get(nivel, 20) < self._umbral:
            return

        registro: dict[str, object] = {
            "runId": self._run_id,
            "ts": datetime.now(UTC).isoformat(),
            "level": nivel,
            "entity": entity,
            "watermark": watermark,
            "rows": rows,
            "mode": "dry-run",
        }
        print(orjson.dumps(_redactar(registro)).decode("utf-8"), flush=True)


def _redactar(valor: object) -> object:
    if isinstance(valor, str):
        resultado = valor
        for patron in _SECRETOS:
            resultado = patron.sub(REDACTADO, resultado)
        return resultado
    if isinstance(valor, dict):
        return {clave: _redactar(item) for clave, item in valor.items()}
    if isinstance(valor, list):
        return [_redactar(item) for item in valor]
    return valor
