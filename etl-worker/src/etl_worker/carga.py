"""Orquestación de la carga real al DW (spec 041, posterior a `040`).

A diferencia del `dry-run`, aquí las entidades se leen de las fuentes reales y
se escriben en el DW en una sola transacción. Las dimensiones pequeñas se
reenvían completas (snapshot) para que una corrida incremental nunca pierda el
padre de un hecho; los hechos usan `(ultima_marca, ultimo_id)` con solape.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from etl_worker.config import Config
from etl_worker.extract.base import Fila, Source
from etl_worker.load.dw import (
    CANCELADOS,
    ConexionDW,
    DwLoader,
    clave_ubicacion,
    dinero,
    entero,
    fecha_date,
    fecha_hora,
    fecha_key,
    hora_key,
    medida,
    rango_edad,
    segundos,
)
from etl_worker.transform.flota import transformar_conductor, transformar_vehiculo
from etl_worker.transform.geografia import transformar_geografia, transformar_persona
from etl_worker.transform.pagos import transformar_pago
from etl_worker.transform.persona import normalizar_email
from etl_worker.transform.viajes import transformar_viaje

SNAPSHOTS: frozenset[str] = frozenset(
    {
        "entidad_federal",
        "ciudad",
        "persona",
        "usuario_email",
        "zona",
        "conductor",
        "vehiculo",
        "comercios",
        "repartidores",
    }
)
FUENTE_POR_ENTIDAD: Mapping[str, str] = {
    **{
        nombre: "POSTGRES"
        for nombre in (
            "entidad_federal",
            "ciudad",
            "persona",
            "usuario_email",
            "zona",
            "conductor",
            "vehiculo",
            "viaje",
            "pago_viaje",
        )
    },
    **{nombre: "MONGO" for nombre in ("pedidos", "comercios", "repartidores")},
}
SOLAPE = timedelta(days=2)


@dataclass(frozen=True)
class ResultadoCarga:
    """Resumen de la corrida; nunca contiene DSNs ni correos."""

    run_id: str
    leidas: dict[str, int]
    cargadas: dict[str, int]
    advertencias: tuple[str, ...]


def _texto(valor: object) -> str:
    return str(valor or "")


def _marca_de(filas: Sequence[Fila]) -> tuple[datetime | None, str | None]:
    if not filas:
        return None, None
    ultima = filas[-1]
    marca = fecha_hora(ultima.get("updated_at"))
    identidad = ultima.get("id", ultima.get("_id"))
    return marca, (str(identidad) if identidad is not None else None)


def date_today() -> date:
    """Se aísla para poder fijar la fecha en pruebas sin reparar el reloj."""
    return date.today()


def leer_todo(
    fuente: Source, nombre: str, config: Config, marca: datetime | None
) -> list[Fila]:
    """Agota todas las páginas antes de avanzar la marca de agua."""
    filas: list[Fila] = []
    actual, ultimo_id = marca, None
    while True:
        pagina = fuente.fetch(
            nombre,
            actual.isoformat() if actual is not None else None,
            ultimo_id,
            config.batch_size,
        )
        filas.extend(pagina)
        if len(pagina) < config.batch_size:
            break
        final = pagina[-1]
        marca_final = fecha_hora(final.get("updated_at"))
        id_final = final.get("id", final.get("_id"))
        if marca_final is None or id_final is None:  # catálogo sin marca: una sola página
            break
        if actual is not None and marca_final == actual and ultimo_id == str(id_final):
            break  # la fuente no avanzó el cursor: evitar bucle infinito
        actual, ultimo_id = marca_final, str(id_final)
    return filas


def cargar(
    config: Config,
    fuentes: Mapping[str, Source],
    conexion_dw: ConexionDW,
    run_id: str,
) -> ResultadoCarga:
    """Extrae, transforma y carga todo; confirmación o reversión en bloque."""
    loader = DwLoader(conexion_dw)
    loader.ejecutar(f"SET search_path TO {config.dw_schema}, public")
    advertencias: list[str] = []
    try:
        extraidas: dict[str, list[Fila]] = {}
        for nombre, fuente in fuentes.items():
            marca: datetime | None = None
            if nombre not in SNAPSHOTS:
                fuente_dw = FUENTE_POR_ENTIDAD.get(nombre, "POSTGRES")
                anterior, _ = loader.marca_actual(fuente_dw, nombre)
                marca = anterior - SOLAPE if anterior else None
            extraidas[nombre] = leer_todo(fuente, nombre, config, marca)

        # Todo se transforma antes de escribir: un error no deja medias filas.
        crudos = {nombre: list(filas) for nombre, filas in extraidas.items()}
        emails_persona = {
            str(fila["id"]): normalizar_email(_texto(fila.get("email")))
            for fila in crudos.get("persona", [])
        }
        emails_usuario = {
            str(fila["id"]): normalizar_email(_texto(fila.get("email")))
            for fila in crudos.get("usuario_email", [])
        }
        personas = [transformar_persona(fila) for fila in crudos.get("persona", [])]
        personas_por_email = {persona["email"]: persona for persona in personas}
        zonas = transformar_geografia(crudos.get("zona", []), crudos.get("ciudad", []))
        conductores = [
            transformar_conductor(fila, emails_persona) for fila in crudos.get("conductor", [])
        ]
        vehiculos = [transformar_vehiculo(fila) for fila in crudos.get("vehiculo", [])]
        for fila in crudos.get("viaje", []):
            transformar_viaje(fila, emails_usuario)  # valida antes de escribir
        pagos = [transformar_pago(fila) for fila in crudos.get("pago_viaje", [])]
        pedidos = list(crudos.get("pedidos", []))
        comercios = {str(fila.get("_id")): fila for fila in crudos.get("comercios", [])}
        repartidores = {
            normalizar_email(_texto(fila.get("email"))): fila
            for fila in crudos.get("repartidores", [])
        }

        ciudades = {entero(fila.get("id")) or 0: fila for fila in crudos.get("ciudad", [])}
        personas_crudas = {str(fila["id"]): fila for fila in crudos.get("persona", [])}
        zonas_por_id = {entero(fila.get("zona_id")) or 0: fila for fila in zonas}
        conductores_por_id = {fila["conductor_id"]: fila for fila in conductores}
        vehiculos_por_conductor = {fila["conductor_id"]: fila for fila in vehiculos}
        conductores_por_email = {fila["email"]: fila for fila in conductores}
        pagos_por_viaje: dict[str, list[Fila]] = defaultdict(list)
        for pago in pagos:
            pagos_por_viaje[str(pago["viaje_id"])].append(pago)

        lote_id = loader.abrir_lote("TODAS", run_id)
        hoy = date_today()
        ahora = datetime.now(UTC)

        # 1. Usuarios (SCD tipo 1). Los emails huérfanos se infieren una sola vez.
        conocidos: set[str] = set()
        for persona in personas:
            persona_id = str(persona["persona_id"])
            ciudad = ciudades.get(persona["ciudad_id"]) or {}
            cruda = personas_crudas.get(persona_id, {})
            conocidos.add(persona["email"])
            loader.upsert_usuario(
                persona["email"],
                persona["nombres"],
                persona["apellidos"],
                rango_edad(cruda.get("fecha_nacimiento")),
                _texto(ciudad.get("entidad_federal_nombre")) or None,
                _texto(ciudad.get("nombre")) or None,
                fecha_date(cruda.get("created_at")),
                False,
            )
        emails_pedido = {
            normalizar_email(_texto(pedido.get("usuario_email")))
            for pedido in pedidos
            if pedido.get("usuario_email")
        }
        huespedes = (emails_pedido | set(repartidores)) - conocidos
        for email in sorted(huespedes):
            loader.upsert_usuario(
                email, "INFERIDO", "INFERIDO", "DESCONOCIDO", None, None, None, True
            )
        if huespedes:
            advertencias.append(f"usuarios_inferidos={len(huespedes)}")

        # 2. Ubicaciones: Neon manda; Mongo solo agrega las que no existen.
        claves_neon: set[str] = set()
        for zona in zonas:
            clave = clave_ubicacion(
                zona["entidad_federal_nombre"], zona["ciudad_nombre"], zona["zona_nombre"]
            )
            claves_neon.add(clave)
            loader.upsert_ubicacion(
                zona["entidad_federal_nombre"], zona["ciudad_nombre"], zona["zona_nombre"],
                bool(zona["activo"]), True,
            )
        zonas_mongo: set[str] = set()
        for pedido in pedidos:
            for nombre_zona in (pedido.get("zona_origen"), pedido.get("zona_destino")):
                if not nombre_zona:
                    continue
                clave = clave_ubicacion(
                    pedido.get("entidad_federal"), pedido.get("ciudad"), nombre_zona
                )
                zonas_mongo.add(clave)
                loader.upsert_ubicacion(
                    pedido.get("entidad_federal"), pedido.get("ciudad"), nombre_zona, True, False
                )
        if faltan := zonas_mongo - claves_neon:
            advertencias.append(f"zonas_sin_equivalente_neon={len(faltan)}")

        # 3. Servicios, métodos de pago y proveedores (SCD tipo 2).
        for categoria in ("MOTO", "ESTANDAR", "EJECUTIVO"):
            loader.upsert_servicio("VIAJE", categoria)
        loader.upsert_servicio("DELIVERY", "SIN CATEGORIA")
        servicios_delivery: dict[str, int] = {}
        proveedores_comercio: dict[str, int] = {}
        for comercio_id, comercio in comercios.items():
            categoria = _texto(comercio.get("categoria")) or "SIN CATEGORIA"
            servicios_delivery[comercio_id] = loader.upsert_servicio("DELIVERY", categoria)
            proveedores_comercio[comercio_id] = loader.upsert_proveedor(
                "COMERCIO",
                comercio_id,
                {
                    "nombre": comercio.get("nombre"),
                    "email": None,
                    "entidad_federal": comercio.get("entidad_federal"),
                    "ciudad": comercio.get("ciudad"),
                    "activo": bool(comercio.get("activo", True)),
                    "rubro": comercio.get("categoria"),
                },
                hoy,
            )
        for conductor in conductores:
            cruda = conductores_por_id.get(conductor["conductor_id"], {})
            persona = personas_crudas.get(_texto(cruda.get("persona_id")), {})
            ciudad = ciudades.get(entero(persona.get("ciudad_id")) or 0) or {}
            vehiculo = vehiculos_por_conductor.get(conductor["conductor_id"]) or {}
            loader.upsert_proveedor(
                "CONDUCTOR",
                conductor["conductor_id"],
                {
                    "nombre": f"{persona.get('nombres', '')} {persona.get('apellidos', '')}".strip()
                    or conductores_por_id[conductor["conductor_id"]]["email"],
                    "email": conductor["email"],
                    "entidad_federal": ciudad.get("entidad_federal_nombre"),
                    "ciudad": ciudad.get("nombre"),
                    "vehiculo_tipo": vehiculo.get("tipo_vehiculo", ""),
                    "vehiculo_marca": vehiculo.get("marca"),
                    "vehiculo_modelo": vehiculo.get("modelo"),
                    "vehiculo_anio": vehiculo.get("anio"),
                    "activo": bool(conductor["activo"]) and bool(vehiculo.get("activo", True)),
                },
                hoy,
            )
        proveedores_repartidor: dict[str, int] = {}
        for email in repartidores:
            persona = personas_por_email.get(email, {})
            ciudad = ciudades.get(entero(persona.get("ciudad_id")) or 0) or {}
            conductor_repartidor = conductores_por_email.get(email)
            vehiculo = (
                vehiculos_por_conductor.get(conductor_repartidor["conductor_id"], {})
                if conductor_repartidor else {}
            )
            proveedores_repartidor[email] = loader.upsert_proveedor(
                "REPARTIDOR",
                email[:64],
                {
                    "nombre": (
                        f"{persona['nombres']} {persona['apellidos']}".strip()
                        if persona else email.split("@")[0]
                    ),
                    "email": email,
                    "entidad_federal": ciudad.get("entidad_federal_nombre"),
                    "ciudad": ciudad.get("nombre"),
                    "vehiculo_tipo": vehiculo.get("tipo_vehiculo", ""),
                    "vehiculo_marca": vehiculo.get("marca"),
                    "vehiculo_modelo": vehiculo.get("modelo"),
                    "vehiculo_anio": vehiculo.get("anio"),
                    "activo": (
                        bool(conductor_repartidor["activo"]) if conductor_repartidor else True
                    ),
                },
                hoy,
            )

        # 4. Productos: se insertan antes de las líneas que los referencian.
        productos: dict[tuple[str, str], int] = {}
        for pedido in pedidos:
            comercio_id = _texto(pedido.get("comercio_id"))
            for item in pedido.get("items_embebidos") or []:
                clave_producto = (comercio_id, _texto(item.get("sku")))
                if clave_producto not in productos:
                    productos[clave_producto] = loader.upsert_producto(
                        comercio_id, item.get("sku"), item.get("nombre"), item.get("categoria")
                    )

        # 5. Hechos de Viajes.
        fact_viajes = 0
        sin_tasa = 0
        for viaje in crudos.get("viaje", []):
            viaje_id = str(viaje["id"])
            intentos = pagos_por_viaje.get(viaje_id, [])
            aprobado = next(
                (pago for pago in intentos if str(pago.get("estado_codigo")) == "APROBADO"), None
            )
            seleccionado = aprobado or (intentos[-1] if intentos else None)
            tasa = (
                dinero(seleccionado["tasa_cambio"])
                if seleccionado and seleccionado.get("tasa_cambio") is not None
                else None
            )
            monto = dinero(viaje["monto_total"])
            moneda = _texto(viaje["moneda"])
            if moneda in ("USD", "USDT"):
                monto_usd: Decimal | None = monto
            elif tasa and tasa != 0:
                monto_usd = (monto / tasa).quantize(Decimal("0.01"))
            else:
                monto_usd = None
                sin_tasa += 1
            estados_pago = {str(pago.get("estado_codigo")) for pago in intentos}
            estado_pago = (
                "APROBADO" if "APROBADO" in estados_pago
                else "PENDIENTE" if "PENDIENTE" in estados_pago
                else "RECHAZADO" if "RECHAZADO" in estados_pago
                else None
            )
            conductor_id = viaje.get("conductor_id")
            email_viaje = emails_usuario.get(str(viaje["pasajero_usuario_id"]))
            zona_origen = zonas_por_id.get(entero(viaje.get("origen_zona_id")) or 0)
            zona_destino = zonas_por_id.get(entero(viaje.get("destino_zona_id")) or 0)
            cierre = viaje.get("fecha_fin") or viaje.get("fecha_cancelacion")
            solicitud = viaje.get("fecha_solicitud")
            loader.upsert_operacion(
                (
                    loader.upsert_servicio("VIAJE", _texto(viaje["categoria_viaje"])),
                    "VIAJE",
                    viaje_id,
                    fecha_key(solicitud),
                    hora_key(solicitud),
                    fecha_key(cierre),
                    loader.usuario_key(email_viaje) if email_viaje else 0,
                    loader.proveedor_actual("CONDUCTOR", str(conductor_id)) if conductor_id else 0,
                    0,
                    loader.upsert_ubicacion(
                        zona_origen["entidad_federal_nombre"], zona_origen["ciudad_nombre"],
                        zona_origen["zona_nombre"], bool(zona_origen["activo"]), True,
                    ) if zona_origen else 0,
                    loader.upsert_ubicacion(
                        zona_destino["entidad_federal_nombre"], zona_destino["ciudad_nombre"],
                        zona_destino["zona_nombre"], bool(zona_destino["activo"]), True,
                    ) if zona_destino else 0,
                    loader.metodo_pago_key(
                        seleccionado.get("metodo_pago") if seleccionado else "SIN_PAGO"
                    ),
                    loader.estado_key("VIAJE", viaje["estado"]),
                    CANCELADOS.get(_texto(viaje.get("cancelado_por"))) or None,
                    estado_pago,
                    moneda,
                    monto,
                    tasa,
                    monto_usd,
                    dinero(viaje["tarifa_base"]),
                    None,
                    None,
                    None,
                    medida(viaje.get("distancia_km")),
                    medida(viaje.get("multiplicador_demanda")),
                    None,
                    segundos(solicitud, viaje.get("fecha_asignacion")),
                    segundos(solicitud, viaje.get("fecha_inicio")),
                    segundos(viaje.get("fecha_inicio"), viaje.get("fecha_fin")),
                    entero(viaje.get("calificacion_viaje")),
                    None,
                    len(intentos),
                    1,
                    lote_id,
                    ahora,
                )
            )
            fact_viajes += 1
        if sin_tasa:
            advertencias.append(f"viajes_ves_sin_tasa={sin_tasa}")

        # 6. Hechos de Delivery y sus líneas.
        fact_pedidos = 0
        lineas = 0
        descuadres = 0
        sin_repartidor = 0
        for pedido in pedidos:
            pedido_id = _texto(pedido.get("_id"))
            comercio_id = _texto(pedido.get("comercio_id"))
            fechas = pedido.get("fechas_embebidas") or {}
            solicitud = fechas.get("fecha_solicitud") or pedido.get("created_at")
            estado = _texto(pedido.get("estado_pedido"))
            if estado == "COMPLETADO":
                cierre = fechas.get("fecha_entrega")
            elif estado == "CANCELADO":
                cierre = fechas.get("fecha_cancelacion") or pedido.get("updated_at")
            else:
                cierre = None
            montos = pedido.get("montos_embebidos") or {}
            pago = pedido.get("pago_embebido") or {}
            calificaciones = pedido.get("calificaciones_embebidas") or {}
            items = pedido.get("items_embebidos") or []
            subtotal = dinero(montos.get("subtotal_items_usd") or 0)
            envio = dinero(montos.get("tarifa_envio_usd") or 0)
            descuento = dinero(montos.get("descuento_usd") or 0)
            total = dinero(montos.get("monto_total_usd") or 0)
            if subtotal + envio - descuento != total or sum(
                (dinero(item.get("subtotal_usd") or 0) for item in items), Decimal(0)
            ) != subtotal:
                descuadres += 1
            tasa = (
                dinero(pago["tasa_cambio"]) if pago.get("tasa_cambio") is not None else None
            )
            email_pedido = (
                normalizar_email(_texto(pedido.get("usuario_email")))
                if pedido.get("usuario_email") else None
            )
            repartidor = _texto(pedido.get("repartidor_email"))
            repartidor = normalizar_email(repartidor) if repartidor else ""
            if estado in ("EN_CURSO", "COMPLETADO") and not repartidor:
                sin_repartidor += 1
            proveedor_key = proveedores_comercio.get(comercio_id, 0)
            operacion_key = loader.upsert_operacion(
                (
                    servicios_delivery.get(comercio_id)
                    or loader.upsert_servicio("DELIVERY", "SIN CATEGORIA"),
                    "DELIVERY",
                    pedido_id,
                    fecha_key(solicitud),
                    hora_key(solicitud),
                    fecha_key(cierre),
                    loader.usuario_key(email_pedido) if email_pedido else 0,
                    proveedor_key,
                    proveedores_repartidor.get(repartidor, 0) if repartidor else 0,
                    loader.upsert_ubicacion(
                        pedido.get("entidad_federal"), pedido.get("ciudad"),
                        pedido.get("zona_origen"), True, False,
                    ),
                    loader.upsert_ubicacion(
                        pedido.get("entidad_federal"), pedido.get("ciudad"),
                        pedido.get("zona_destino"), True, False,
                    ),
                    loader.metodo_pago_key(pago.get("metodo_pago") or "SIN_PAGO"),
                    loader.estado_key("DELIVERY", estado),
                    CANCELADOS.get(_texto(pedido.get("cancelado_por"))) or None,
                    pago.get("estado_pago") if pago else None,
                    "USD",
                    total,
                    tasa,
                    total,
                    None,
                    subtotal,
                    envio,
                    descuento,
                    medida(pedido.get("distancia_km")),
                    None,
                    sum(entero(item.get("cantidad")) or 0 for item in items),
                    segundos(solicitud, fechas.get("fecha_asignacion")),
                    segundos(solicitud, fechas.get("fecha_recogida")),
                    segundos(fechas.get("fecha_recogida"), fechas.get("fecha_entrega")),
                    entero(calificaciones.get("calificacion_pedido")),
                    entero(calificaciones.get("calificacion_repartidor")),
                    1 if pago else 0,
                    1,
                    lote_id,
                    ahora,
                )
            )
            lineas_pedido = []
            for numero, item in enumerate(items, start=1):
                clave_producto = (comercio_id, _texto(item.get("sku")))
                lineas_pedido.append(
                    (
                        numero,
                        entero(item.get("cantidad")) or 0,
                        productos[clave_producto],
                        dinero(item.get("precio_unitario_usd") or 0),
                        dinero(item.get("subtotal_usd") or 0),
                    )
                )
            loader.reemplazar_items(
                operacion_key,
                lote_id,
                fecha_key(solicitud),
                loader.usuario_key(email_pedido) if email_pedido else 0,
                proveedor_key,
                lineas_pedido,
            )
            fact_pedidos += 1
            lineas += len(lineas_pedido)
        if descuadres:
            advertencias.append(f"pedidos_con_descuadre={descuadres}")
        if sin_repartidor:
            advertencias.append(f"pedidos_sin_repartidor={sin_repartidor}")

        # 7. Marcas y cierre del lote, dentro de la misma transacción.
        for nombre, filas in extraidas.items():
            marca, ultimo = _marca_de(filas)
            loader.avanzar_marca(
                FUENTE_POR_ENTIDAD.get(nombre, "POSTGRES"), nombre, marca, ultimo
            )
        loader.cerrar_lote(
            lote_id,
            sum(len(filas) for filas in extraidas.values()),
            fact_viajes + fact_pedidos + lineas,
            "; ".join(advertencias),
        )
        loader.commit()
    except Exception:
        loader.rollback()
        raise

    return ResultadoCarga(
        run_id,
        {nombre: len(filas) for nombre, filas in extraidas.items()},
        {"fact_operaciones": fact_viajes + fact_pedidos, "fact_items_pedido": lineas},
        tuple(advertencias),
    )
