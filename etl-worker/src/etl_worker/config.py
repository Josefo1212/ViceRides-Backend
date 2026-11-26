"""Configuración validada al arrancar, sin imprimir secretos (FR-002)."""

from collections.abc import Mapping

from pydantic import BaseModel, Field, ValidationError

from etl_worker.errors import ConfigError

_NOMBRES = (
    "NODE_ENV",
    "SERVICE_NAME",
    "OLTP_DSN",
    "OLTP_DB",
    "ATLAS_URI",
    "ATLAS_DB",
    "DW_DSN",
    "DW_SCHEMA",
    "CHECKPOINT_PATH",
    "BATCH_SIZE",
    "LOG_LEVEL",
)


class Config(BaseModel):
    """Valores de ejecución del worker.

    En `040` el `dry-run` es obligatorio: no hay DW y ninguna fuente es
    accesible sin DSNs. Si aparece `DW_DSN`, se aborta sin abrir conexión.
    """

    node_env: str = Field(validation_alias="NODE_ENV", pattern="^(development|test|production)$")
    service_name: str = Field(default="etl-worker", validation_alias="SERVICE_NAME")
    oltp_dsn: str | None = Field(default=None, validation_alias="OLTP_DSN")
    oltp_db: str | None = Field(default=None, validation_alias="OLTP_DB")
    atlas_uri: str | None = Field(default=None, validation_alias="ATLAS_URI")
    atlas_db: str = Field(default="db_delivery", validation_alias="ATLAS_DB")
    dw_schema: str = Field(default="etl", validation_alias="DW_SCHEMA")
    checkpoint_path: str = Field(
        default=".etl/checkpoints.json", validation_alias="CHECKPOINT_PATH"
    )
    batch_size: int = Field(default=500, gt=0, validation_alias="BATCH_SIZE")
    log_level: str = Field(
        default="info",
        pattern="^(debug|info|warning|error)$",
        validation_alias="LOG_LEVEL",
    )

    @property
    def dry_run(self) -> bool:
        return True


def load_config(environ: Mapping[str, str] | None = None) -> Config:
    """Valida el entorno y devuelve una configuración inmutable.

    Solo se leen las variables conocidas. Los valores vacíos se tratan como
    ausentes. El error resultante nombra las variables, nunca sus valores.
    """
    fuente: Mapping[str, str] = environ if environ is not None else _entorno()
    datos = {
        nombre: (valor or None)
        for nombre in _NOMBRES
        if (valor := fuente.get(nombre, "").strip())
    }

    try:
        config = Config.model_validate(datos)
    except ValidationError as exc:
        nombres = sorted({str(error["loc"][0]) for error in exc.errors() if error["loc"]})
        raise ConfigError("configuración inválida: " + ", ".join(nombres)) from None

    if "DW_DSN" in datos:
        raise ConfigError("carga real no disponible sin DW: DW_DSN")

    return config


def _entorno() -> Mapping[str, str]:
    import os

    return dict(os.environ)
