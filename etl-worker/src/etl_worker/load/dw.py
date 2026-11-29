"""Loader real hacia el DW de `db/dw_init.sql` (esquema `public`).

Toda la corrida ocurre en una sola transacción: dimensiones, hechos,
`etl_lote` y `etl_marca_agua`. La idempotencia viene de las llaves naturales
del DW (`ON CONFLICT`), nunca de borrar y reinsertar hechos. Los importes se
envían como `Decimal` a columnas `numeric`; jamás como `float`.
"""

from __future__ import annotations

import hashlib
import unicodedata
from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Protocol
from zoneinfo import ZoneInfo

import orjson

from etl_worker.errors import LoadError
from etl_worker.transform.decimales import a_decimal

ZONA = ZoneInfo("America/Caracas")
INICIO_MARCA = "1970-01-01 00:00:00+00"


class CursorDW(Protocol):
    """Interfaz mínima del cursor que usa el loader."""

    def execute(self, sql: str, params: Sequence[object] | None = None) -> None: ...

    def fetchone(self) -> tuple[object, ...] | None: ...

    def fetchall(self) -> list[tuple[object, ...]]: ...


class ConexionDW(Protocol):
    """Interfaz mínima de la conexión; la inyecta la CLI."""

    def cursor(self) -> CursorDW: ...

    def commit(self) -> None: ...

    def rollback(self) -> None: ...


def fecha_hora(valor: object) -> datetime | None:
    """Parsea timestamptz de Postgres o ISO-8601 de Mongo sin perder el offset."""
    if valor is None:
        return None
    if isinstance(valor, date) and not isinstance(valor, datetime):
        return datetime(valor.year, valor.month, valor.day, tzinfo=UTC)
    if isinstance(valor, datetime):
        resultado = valor
    elif isinstance(valor, str):
        try:
            resultado = datetime.fromisoformat(valor.replace("Z", "+00:00"))
        except ValueError as exc:
            raise LoadError("fecha no convertible") from exc
    else:
        raise LoadError("fecha no convertible")
    return resultado if resultado.tzinfo else resultado.replace(tzinfo=UTC)


def normalizar(valor: object) -> str:
    """Minúsculas, sin acentos y sin espacios sobrantes para llaves naturales."""
    texto = str(valor or "").strip().lower()
    return "".join(c for c in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(c))


def clave_ubicacion(entidad: object, ciudad: object, zona: object) -> str:
    return "|".join(normalizar(parte) for parte in (entidad, ciudad, zona))


def fecha_key(valor: object) -> int:
    """YYYYMMDD en America/Caracas; 0 si cae fuera del calendario 2020-2040."""
    instante = fecha_hora(valor)
    if instante is None:
        return 0
    clave = int(instante.astimezone(ZONA).strftime("%Y%m%d"))
    return clave if 20_000_101 <= clave <= 20_401_231 else 0


def fecha_date(valor: object) -> date | None:
    if isinstance(valor, date) and not isinstance(valor, datetime):
        return valor
    instante = fecha_hora(valor)
    return instante.astimezone(ZONA).date() if instante else None


def hora_key(valor: object) -> int:
    instante = fecha_hora(valor)
    return instante.astimezone(ZONA).hour if instante else 0


def segundos(inicio: object, fin: object) -> int | None:
    primero, ultimo = fecha_hora(inicio), fecha_hora(fin)
    if primero is None or ultimo is None:
        return None
    diferencia = int((ultimo - primero).total_seconds())
    return diferencia if diferencia >= 0 else None


def dinero(valor: object) -> Decimal:
    """Decimal128, Decimal, entero o cadena; rechaza `float` y booleanos."""
    if isinstance(valor, Decimal):
        return valor
    if hasattr(valor, "to_decimal"):  # bson.Decimal128
        return Decimal(str(valor.to_decimal()))
    if isinstance(valor, bool) or valor is None:
        raise LoadError("importe no convertible")
    if isinstance(valor, (int, str)):
        return a_decimal(valor)
    raise LoadError("importe no convertible")


def medida(valor: object) -> Decimal | None:
    """Medidas no monetarias: acepta el `double` de JavaScript vía `str()`."""
    if valor is None:
        return None
    if isinstance(valor, Decimal):
        return valor
    if isinstance(valor, bool):
        raise LoadError("medida no convertible")
    return Decimal(str(valor))


def entero(valor: object) -> int | None:
    if valor is None:
        return None
    if isinstance(valor, bool):
        raise LoadError("entero no convertible")
    try:
        return int(str(valor))
    except (TypeError, ValueError) as exc:
        raise LoadError("entero no convertible") from exc


def clave(valor: object) -> int:
    resultado = entero(valor)
    if resultado is None:
        raise LoadError("clave no convertible")
    return resultado


def rango_edad(nacimiento: object) -> str:
    if nacimiento is None:
        return "DESCONOCIDO"
    if isinstance(nacimiento, date):
        cumple = nacimiento
    else:
        try:
            cumple = date.fromisoformat(str(nacimiento)[:10])
        except ValueError:
            return "DESCONOCIDO"
    hoy = date.today()
    anos = hoy.year - cumple.year - ((hoy.month, hoy.day) < (cumple.month, cumple.day))
    if anos < 18:
        return "DESCONOCIDO"
    for limite, etiqueta in ((24, "18-24"), (34, "25-34"), (44, "35-44"), (54, "45-54")):
        if anos <= limite:
            return etiqueta
    return "55+"


CANCELADOS: Mapping[str, str] = {
    "PASAJERO": "CLIENTE",
    "CONDUCTOR": "TRANSPORTISTA",
    "CLIENTE": "CLIENTE",
    "TRANSPORTISTA": "TRANSPORTISTA",
    "COMERCIO": "COMERCIO",
    "SISTEMA": "SISTEMA",
}

_OPERACION_COLUMNAS: tuple[str, ...] = (
    "servicio_key",
    "tipo_servicio",
    "id_origen",
    "fecha_solicitud_key",
    "hora_solicitud_key",
    "fecha_cierre_key",
    "usuario_key",
    "proveedor_key",
    "repartidor_key",
    "ubicacion_origen_key",
    "ubicacion_destino_key",
    "metodo_pago_key",
    "estado_key",
    "cancelado_por",
    "estado_pago",
    "moneda",
    "monto_total",
    "tasa_cambio",
    "monto_usd",
    "tarifa_base",
    "subtotal_items",
    "costo_envio",
    "descuento",
    "distancia_km",
    "multiplicador_demanda",
    "num_items",
    "tiempo_asignacion_seg",
    "tiempo_espera_seg",
    "duracion_seg",
    "calificacion",
    "calificacion_repartidor",
    "intentos_pago",
    "cantidad",
    "lote_id",
    "actualizado_en",
)

_SQL_OPERACION = (
    f"INSERT INTO fact_operaciones ({','.join(_OPERACION_COLUMNAS)}) VALUES "
    f"({','.join(['%s'] * len(_OPERACION_COLUMNAS))}) "
    "ON CONFLICT (tipo_servicio, id_origen) DO UPDATE SET "
    + ",".join(
        f"{columna}=EXCLUDED.{columna}"
        for columna in _OPERACION_COLUMNAS
        if columna not in ("tipo_servicio", "id_origen")
    )
    + " RETURNING operacion_key"
)


class DwLoader:
    """Escritor del DW; no abre la conexión y no conoce las fuentes."""

    def __init__(self, conexion: ConexionDW) -> None:
        self._conexion = conexion
        self._cursor = conexion.cursor()

    def ejecutar(self, sql: str, parametros: Sequence[object] = ()) -> None:
        try:
            self._cursor.execute(sql, tuple(parametros))
        except Exception as exc:
            raise LoadError("escritura del DW fallida") from exc

    def uno(self, sql: str, parametros: Sequence[object] = ()) -> tuple[object, ...] | None:
        self.ejecutar(sql, parametros)
        return self._cursor.fetchone()

    def commit(self) -> None:
        self._conexion.commit()

    def rollback(self) -> None:
        self._conexion.rollback()

    def abrir_lote(self, fuente: str, run_id: str) -> int:
        fila = self.uno(
            "INSERT INTO etl_lote (fuente, mensaje) VALUES (%s, %s) RETURNING lote_id",
            (fuente, f"run_id={run_id}"),
        )
        if fila is None:
            raise LoadError("no se pudo abrir el lote")
        return clave(fila[0])

    def cerrar_lote(
        self, lote_id: int, leidas: int, cargadas: int, mensaje: str, estado: str = "OK"
    ) -> None:
        self.ejecutar(
            "UPDATE etl_lote SET finalizado_en=now(), estado=%s::estado_lote_enum, "
            "filas_leidas=%s, filas_cargadas=%s, mensaje=%s WHERE lote_id=%s",
            (estado, leidas, cargadas, mensaje[:4000], lote_id),
        )

    def marca_actual(self, fuente: str, entidad: str) -> tuple[datetime | None, str | None]:
        fila = self.uno(
            "SELECT ultima_marca, ultimo_id FROM etl_marca_agua WHERE fuente=%s AND entidad=%s",
            (fuente, entidad),
        )
        if fila is None:
            return None, None
        marca = fecha_hora(fila[0])
        if marca is not None and marca.isoformat().startswith("1970-01-01T00:00:00"):
            return None, None
        return marca, (str(fila[1]) if fila[1] is not None else None)

    def avanzar_marca(
        self, fuente: str, entidad: str, marca: datetime | None, ultimo_id: str | None
    ) -> None:
        if marca is None:
            return
        self.ejecutar(
            "UPDATE etl_marca_agua SET "
            "ultima_marca=CASE WHEN %s::timestamptz > ultima_marca THEN %s::timestamptz "
            "ELSE ultima_marca END, "
            "ultimo_id=CASE WHEN %s::timestamptz > ultima_marca THEN %s ELSE ultimo_id END, "
            "actualizado=now() WHERE fuente=%s AND entidad=%s",
            (marca, marca, marca, ultimo_id, fuente, entidad),
        )

    def usuario_existe(self, email: str) -> bool:
        return self.uno("SELECT 1 FROM dim_usuario WHERE email=%s", (email,)) is not None

    def usuario_key(self, email: str | None) -> int:
        if not email:
            return 0
        fila = self.uno("SELECT usuario_key FROM dim_usuario WHERE email=%s", (email,))
        return 0 if fila is None else clave(fila[0])

    def upsert_usuario(
        self,
        email: str,
        nombres: str,
        apellidos: str,
        rango: str,
        entidad: str | None,
        ciudad: str | None,
        registro: date | None,
        inferido: bool,
    ) -> int:
        fila = self.uno(
            "INSERT INTO dim_usuario "
            "(email,nombres,apellidos,nombre_completo,rango_edad,entidad_federal,ciudad,"
            "fecha_registro,es_inferido) VALUES (%s,%s,%s,%s,%s::rango_edad_enum,%s,%s,%s,%s) "
            "ON CONFLICT (email) DO UPDATE SET nombres=EXCLUDED.nombres, "
            "apellidos=EXCLUDED.apellidos, nombre_completo=EXCLUDED.nombre_completo, "
            "rango_edad=EXCLUDED.rango_edad, entidad_federal=EXCLUDED.entidad_federal, "
            "ciudad=EXCLUDED.ciudad, fecha_registro=EXCLUDED.fecha_registro, "
            "es_inferido=EXCLUDED.es_inferido RETURNING usuario_key",
            (
                email,
                nombres[:80],
                apellidos[:80],
                f"{nombres} {apellidos}"[:161],
                rango,
                (entidad or "")[:60] or None,
                (ciudad or "")[:60] or None,
                registro,
                inferido,
            ),
        )
        if fila is None:
            raise LoadError("no se pudo cargar dim_usuario")
        return clave(fila[0])

    def upsert_servicio(self, tipo: str, categoria: str) -> int:
        self.ejecutar(
            "INSERT INTO dim_servicio (tipo_servicio,categoria) "
            "VALUES (%s::tipo_servicio_enum,%s) ON CONFLICT DO NOTHING",
            (tipo, categoria[:60]),
        )
        fila = self.uno(
            "SELECT servicio_key FROM dim_servicio WHERE tipo_servicio=%s::tipo_servicio_enum "
            "AND categoria=%s",
            (tipo, categoria[:60]),
        )
        if fila is None:
            raise LoadError("no se pudo cargar dim_servicio")
        return clave(fila[0])

    def estado_key(self, tipo: str, origen: object) -> int:
        fila = self.uno(
            "SELECT estado_key FROM dim_estado WHERE tipo_servicio=%s::tipo_servicio_enum "
            "AND estado_origen=%s",
            (tipo, str(origen)),
        )
        if fila is None:
            raise LoadError("estado no homologado en el DW")
        return clave(fila[0])

    def upsert_ubicacion(
        self, entidad: object, ciudad: object, zona: object, activo: bool, sobrescribir: bool
    ) -> int:
        accion = "EXCLUDED.activo" if sobrescribir else "dim_ubicacion.activo"
        fila = self.uno(
            "INSERT INTO dim_ubicacion (clave_norm,entidad_federal,ciudad,zona,activo) "
            "VALUES (%s,%s,%s,%s,%s) ON CONFLICT (clave_norm) DO UPDATE SET activo=" + accion +
            " RETURNING ubicacion_key",
            (
                clave_ubicacion(entidad, ciudad, zona),
                str(entidad or "NO APLICA")[:60],
                str(ciudad or "NO APLICA")[:60],
                str(zona or "NO APLICA")[:80],
                activo,
            ),
        )
        if fila is None:
            raise LoadError("no se pudo cargar dim_ubicacion")
        return clave(fila[0])

    def proveedor_actual(self, tipo: str, id_origen: str) -> int:
        fila = self.uno(
            "SELECT proveedor_key FROM dim_proveedor WHERE tipo_proveedor=%s::tipo_proveedor_enum "
            "AND id_origen=%s AND es_actual",
            (tipo, id_origen[:64]),
        )
        return 0 if fila is None else clave(fila[0])

    def upsert_proveedor(
        self,
        tipo: str,
        id_origen: str,
        atributos: Mapping[str, object],
        fecha_desde: date,
    ) -> int:
        """SCD tipo 2: cierra la versión anterior si cambia el hash de atributos."""
        serializable = {
            clave: (str(valor) if isinstance(valor, Decimal) else valor)
            for clave, valor in atributos.items()
        }
        hash_actual = hashlib.sha256(
            orjson.dumps(serializable, option=orjson.OPT_SORT_KEYS)
        ).hexdigest()
        fila = self.uno(
            "SELECT proveedor_key, hash_atributos, fecha_desde FROM dim_proveedor "
            "WHERE tipo_proveedor=%s::tipo_proveedor_enum AND id_origen=%s AND es_actual",
            (tipo, id_origen[:64]),
        )
        if fila is not None and str(fila[1]) == hash_actual:
            return clave(fila[0])

        if fila is not None:
            anterior = fecha_date(fila[2]) or fecha_desde
            valores = self._atributos_sql(atributos, hash_actual)
            if anterior >= fecha_desde:
                self.ejecutar(
                    "UPDATE dim_proveedor SET nombre=%s, email=%s, entidad_federal=%s, "
                    "ciudad=%s, vehiculo_tipo=NULLIF(%s, '')::tipo_vehiculo_enum, "
                    "vehiculo_marca=%s, vehiculo_modelo=%s, "
                    "vehiculo_anio=%s, rubro=%s, activo=%s, hash_atributos=%s "
                    "WHERE proveedor_key=%s",
                    (valores[1], valores[0], *valores[2:], clave(fila[0])),
                )
                return clave(fila[0])
            self.ejecutar(
                "UPDATE dim_proveedor SET fecha_hasta=%s, es_actual=false WHERE proveedor_key=%s",
                (anterior - timedelta(days=1), clave(fila[0])),
            )

        nueva = self.uno(
            "INSERT INTO dim_proveedor "
            "(tipo_proveedor,id_origen,email,nombre,entidad_federal,ciudad,vehiculo_tipo,"
            "vehiculo_marca,vehiculo_modelo,vehiculo_anio,rubro,activo,hash_atributos,fecha_desde) "
            "VALUES (%s::tipo_proveedor_enum,%s,%s,%s,%s,%s,"
            "NULLIF(%s, '')::tipo_vehiculo_enum,"
            "%s,%s,%s,%s,%s,%s,%s) RETURNING proveedor_key",
            (tipo, id_origen[:64], *self._atributos_sql(atributos, hash_actual), fecha_desde),
        )
        if nueva is None:
            raise LoadError("no se pudo cargar dim_proveedor")
        return clave(nueva[0])

    @staticmethod
    def _atributos_sql(
        atributos: Mapping[str, object], hash_actual: str
    ) -> tuple[object, ...]:
        """Orden: email, nombre, entidad, ciudad, vehículo, resto y hash."""
        vehiculo = str(atributos.get("vehiculo_tipo") or "")
        return (
            atributos.get("email"),
            str(atributos.get("nombre") or "SIN NOMBRE")[:160],
            atributos.get("entidad_federal"),
            atributos.get("ciudad"),
            vehiculo,
            atributos.get("vehiculo_marca"),
            atributos.get("vehiculo_modelo"),
            atributos.get("vehiculo_anio"),
            atributos.get("rubro"),
            bool(atributos.get("activo", True)),
            hash_actual,
        )

    def metodo_pago_key(self, metodo: object) -> int:
        nombre = str(metodo or "SIN_PAGO")
        if nombre == "SIN_PAGO":
            return 0
        tipo = "EFECTIVO" if nombre == "EFECTIVO" else "DIGITAL"
        self.ejecutar(
            "INSERT INTO dim_metodo_pago (metodo_pago,tipo_pago) VALUES (%s,%s::tipo_pago_enum) "
            "ON CONFLICT DO NOTHING",
            (nombre[:30], tipo),
        )
        fila = self.uno(
            "SELECT metodo_pago_key FROM dim_metodo_pago WHERE metodo_pago=%s", (nombre,)
        )
        return 0 if fila is None else clave(fila[0])

    def upsert_producto(
        self, comercio_id: str, sku: object, nombre: object, categoria: object
    ) -> int:
        fila = self.uno(
            "INSERT INTO dim_producto (comercio_id_origen,sku,nombre,categoria) "
            "VALUES (%s,%s,%s,%s) ON CONFLICT (comercio_id_origen,sku) DO UPDATE SET "
            "nombre=EXCLUDED.nombre, categoria=EXCLUDED.categoria RETURNING producto_key",
            (comercio_id[:64], str(sku)[:60], str(nombre or "SIN NOMBRE")[:160],
             str(categoria)[:60] if categoria is not None else None),
        )
        if fila is None:
            raise LoadError("no se pudo cargar dim_producto")
        return clave(fila[0])

    def upsert_operacion(self, valores: Sequence[object]) -> int:
        if len(valores) != len(_OPERACION_COLUMNAS):
            raise LoadError("número de columnas incorrecto en fact_operaciones")
        fila = self.uno(_SQL_OPERACION, valores)
        if fila is None:
            raise LoadError("no se pudo cargar fact_operaciones")
        return clave(fila[0])

    def reemplazar_items(
        self,
        operacion_key: int,
        lote_id: int,
        fecha_key_valor: int,
        usuario_key: int,
        proveedor_key: int,
        items: Sequence[tuple[int, int, int, Decimal, Decimal]],
    ) -> None:
        self.ejecutar("DELETE FROM fact_items_pedido WHERE operacion_key=%s", (operacion_key,))
        for linea, cantidad, producto_key, precio, subtotal in items:
            self.ejecutar(
                "INSERT INTO fact_items_pedido "
                "(operacion_key,linea,producto_key,proveedor_key,fecha_solicitud_key,"
                "usuario_key,cantidad,precio_unitario_usd,subtotal_usd,lote_id) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (operacion_key, linea, producto_key, proveedor_key, fecha_key_valor,
                 usuario_key, cantidad, precio, subtotal, lote_id),
            )
