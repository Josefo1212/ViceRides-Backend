"""Errores tipados del ETL (Art. 5.4 adaptado a Python)."""


class ErrorEtl(Exception):
    """Base de los errores del ETL; nunca se lanzan cadenas sueltas."""


class ConfigError(ErrorEtl):
    """Configuración ausente o inválida; el mensaje no incluye valores."""


class QueriesError(ErrorEtl):
    """Catálogo de SQL inválido o con sentencias que no son SELECT."""


class ExtraccionError(ErrorEtl):
    """Falló la extracción de una entidad (parámetros o conexión)."""


class CheckpointError(ErrorEtl):
    """El checkpoint no se pudo leer o avanzar de forma atómica."""


class TransformError(ErrorEtl):
    """Fallo de transformación; el mensaje no incluye PII."""


class EstadoNoHomologadoError(TransformError):
    """El estado operativo no está en el mapa 1:1 de la spec 040."""


class LoadError(ErrorEtl):
    """El destino no pudo persistir el lote de forma atómica."""
