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
    "DATABASE_URL",
    "DW_SCHEMA",
    "DW_AUTO_INIT",
    "CHECKPOINT_PATH",
    "BATCH_SIZE",
    "LOG_LEVEL",
)


class Config(BaseModel):
    """Valores de ejecución del worker.

    `dry_run` sigue siendo el modo por defecto (spec 040). La carga real es
    opt-in (`--load`) y exige los DSNs de las tres bases; nunca se habilita
    sola por la presencia de `DW_DSN`. `DATABASE_URL` se acepta como alias
    legado de `DW_DSN` porque así viene en el `.env` local del worker.
    """

    node_env: str = Field(validation_alias="NODE_ENV", pattern="^(development|test|production)$")
    service_name: str = Field(default="etl-worker", validation_alias="SERVICE_NAME")
    oltp_dsn: str | None = Field(default=None, validation_alias="OLTP_DSN")
    oltp_db: str | None = Field(default=None, validation_alias="OLTP_DB")
    atlas_uri: str | None = Field(default=None, validation_alias="ATLAS_URI")
    atlas_db: str = Field(default="db_delivery", validation_alias="ATLAS_DB")
    dw_dsn: str | None = Field(default=None, validation_alias="DW_DSN")
    dw_schema: str = Field(default="dw", validation_alias="DW_SCHEMA")
    dw_auto_init: bool = Field(default=True, validation_alias="DW_AUTO_INIT")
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
        """Compatibilidad: el modo lo decide la CLI, no el entorno."""
        return True

    def __repr__(self) -> str:
        """Nunca expone cadenas de conexión en logs ni en tracebacks."""
        campos = ", ".join(
            f"{nombre}={'***' if nombre.endswith('_dsn') or nombre == 'atlas_uri' else valor!r}"
            for nombre, valor in self.__dict__.items()
        )
        return f"Config({campos})"

    __str__ = __repr__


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

    # El alias legado solo se usa si no se definió DW_DSN explícitamente.
    if config.dw_dsn is None and (url := datos.get("DATABASE_URL")) is not None:
        config = config.model_copy(update={"dw_dsn": url})

    return config


def _entorno() -> Mapping[str, str]:
    import os

    return dict(os.environ)
