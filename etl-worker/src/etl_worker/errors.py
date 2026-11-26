"""Errores tipados del ETL (Art. 5.4 adaptado a Python)."""


class ErrorEtl(Exception):
    """Base de los errores del ETL; nunca se lanzan cadenas sueltas."""


class ConfigError(ErrorEtl):
    """Configuración ausente o inválida; el mensaje no incluye valores."""
