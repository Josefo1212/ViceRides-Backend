import { fileURLToPath } from 'node:url';
import type { QueryResult, QueryResultRow } from 'pg';
import type { Database } from '../../database/Database.js';
import { ErrorNegocio } from '../../errors/ErrorNegocio.js';
import { boWarn } from '../../lib/bo-log.js';
import type { UserContext } from '../../lib/context.js';
import { emitTripEvent } from '../../lib/events.js';
import { requireIdentity } from '../../lib/identity.js';
import { puedeTransitar } from './estados.js';
import { calcularTarifa, type CategoriaTarifa, type Moneda } from './tarifa.js';
import {
  bind,
  loadQueryCatalog,
  requireQuery,
  type QueryCatalog,
  type QueryDefinition,
} from './loader.js';

/**
 * Catálogo del subsistema, cargado una sola vez al importar el módulo (los BO
 * reflejables solo reciben `(db, userContext)`, Art. 4.5). En el build, el
 * `queries.yaml` se copia a `dist/` con la misma ruta relativa.
 */
const QUERIES: QueryCatalog = loadQueryCatalog(
  fileURLToPath(new URL('./queries.yaml', import.meta.url)),
);

const require = (name: string): QueryDefinition => requireQuery(QUERIES, name);

/** Mínimo común de `Database` y `PoolClient` para consultar. */
interface Consultador {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

type CategoriaApi = 'MOTO' | 'STANDARD' | 'EXECUTIVE';
type TripStatus = 'REQUESTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
type CancelledBy = 'PASSENGER' | 'DRIVER' | 'SYSTEM';
type EstadoBd = 'SOLICITADO' | 'EN_CURSO' | 'COMPLETADO' | 'CANCELADO';
type MotivoBd = 'PASAJERO' | 'CONDUCTOR' | 'SISTEMA';

export interface TripLocationInput {
  readonly lat: number;
  readonly lng: number;
  readonly address?: string;
  readonly label?: string;
  readonly placeId?: string;
}

/** Entrada de `REQUEST_TRIP`. El pasajero NO forma parte de ella (FR-005). */
export interface SolicitarViajeInput {
  readonly origenZonaId?: number;
  readonly destinoZonaId?: number;
  readonly origin?: TripLocationInput;
  readonly destination?: TripLocationInput;
  readonly categoria?: CategoriaApi;
  readonly moneda?: Moneda;
  readonly distanciaKm: number;
}

/** Entrada de `LIST_MY_TRIPS` (todos los filtros opcionales). */
export interface ListarMisViajesInput {
  readonly estado?: TripStatus;
  readonly page?: number;
  readonly pageSize?: number;
}

/** Entrada de `GET_TRIP` y `CANCEL_TRIP`. */
export interface ObtenerViajeInput {
  readonly tripId: string;
}

/**
 * Entrada de `CANCEL_TRIP_BY_SYSTEM`. `reason` solo alimenta el evento WS;
 * no existe columna en `viaje` y nunca se envía al SQL (Art. 2.4).
 */
export interface CancelarPorSistemaInput extends ObtenerViajeInput {
  readonly reason?: string;
}

export interface TripLocation {
  readonly lat: number | null;
  readonly lng: number | null;
  readonly address: string | null;
}

/** Viaje en la forma del contrato, en inglés `camelCase` (Art. 4.4). */
export interface TripItem {
  readonly id: string;
  readonly passengerUserId: string;
  readonly driverId: string | null;
  readonly originZoneId: number;
  readonly originZone: string;
  readonly origin: TripLocation;
  readonly destinationZoneId: number;
  readonly destinationZone: string;
  readonly destination: TripLocation;
  readonly category: CategoriaApi;
  readonly currency: Moneda;
  readonly distanceKm: number;
  readonly baseFare: number;
  readonly demandMultiplier: number;
  readonly totalAmount: number;
  readonly status: TripStatus;
  readonly cancelledBy: CancelledBy | null;
  readonly rating: number | null;
  readonly requestedAt: string;
  readonly assignedAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly cancelledAt: string | null;
  /** `viaje` no tiene columna `created_at`: equivale a `requestedAt`. */
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Respuesta de `LIST_MY_TRIPS` (Art. 4.2). */
export interface ListarMisViajesData {
  readonly items: TripItem[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

interface ViajeRow extends QueryResultRow {
  id: string;
  pasajero_usuario_id: string;
  conductor_id: string | null;
  origen_zona_id: number;
  origen_zona: string;
  origen_lat: string | number | null;
  origen_lng: string | number | null;
  origen_direccion: string | null;
  destino_zona_id: number;
  destino_zona: string;
  destino_lat: string | number | null;
  destino_lng: string | number | null;
  destino_direccion: string | null;
  categoria_viaje: CategoriaTarifa;
  moneda: Moneda;
  distancia_km: string;
  tarifa_base: string;
  multiplicador_demanda: string;
  monto_total: string;
  estado: EstadoBd;
  cancelado_por: MotivoBd | null;
  calificacion_viaje: number | null;
  fecha_solicitud: Date;
  fecha_asignacion: Date | null;
  fecha_inicio: Date | null;
  fecha_fin: Date | null;
  fecha_cancelacion: Date | null;
  updated_at: Date;
}

interface TotalRow extends QueryResultRow {
  total: number;
}

interface IdRow extends QueryResultRow {
  id: string;
}

interface ZonaRow extends QueryResultRow {
  id: number;
  ciudad_id: number;
  activo: boolean;
  lat: string | number | null;
  lng: string | number | null;
}

interface CandidatoRow extends QueryResultRow {
  id: string;
  persona_id: string;
  calificacion_promedio: string;
  created_at: Date;
}

interface ConductorRow extends QueryResultRow {
  id: string;
  activo: boolean;
  disponible: boolean;
}

/** Traducciones del contrato (camelCase) a los enums de la BD y viceversa. */
const CATEGORIA_BD: Readonly<Record<CategoriaApi, CategoriaTarifa>> = Object.freeze({
  MOTO: 'MOTO',
  STANDARD: 'ESTANDAR',
  EXECUTIVE: 'EJECUTIVO',
});
const CATEGORIA_API: Readonly<Record<CategoriaTarifa, CategoriaApi>> = Object.freeze({
  MOTO: 'MOTO',
  ESTANDAR: 'STANDARD',
  EJECUTIVO: 'EXECUTIVE',
});
const ESTADO_BD: Readonly<Record<TripStatus, EstadoBd>> = Object.freeze({
  REQUESTED: 'SOLICITADO',
  IN_PROGRESS: 'EN_CURSO',
  COMPLETED: 'COMPLETADO',
  CANCELLED: 'CANCELADO',
});
const ESTADO_API: Readonly<Record<EstadoBd, TripStatus>> = Object.freeze({
  SOLICITADO: 'REQUESTED',
  EN_CURSO: 'IN_PROGRESS',
  COMPLETADO: 'COMPLETED',
  CANCELADO: 'CANCELLED',
});
const CANCELADO_API: Readonly<Record<MotivoBd, CancelledBy>> = Object.freeze({
  PASAJERO: 'PASSENGER',
  CONDUCTOR: 'DRIVER',
  SISTEMA: 'SYSTEM',
});

/**
 * Compatibilidad categoría → tipos de vehículo (enums de BD, 014). El arreglo
 * se pasa como parámetro `ANY($1::tipo_vehiculo_enum[])`: nunca se concatena SQL.
 */
const TIPOS_VEHICULO: Readonly<Record<CategoriaApi, readonly string[]>> = Object.freeze({
  MOTO: ['MOTO'],
  STANDARD: ['CARRO', 'CAMIONETA'],
  EXECUTIVE: ['CARRO', 'CAMIONETA'],
});

const PAGE_SIZE_DEFAULT = 20;
const PAGE_SIZE_MAX = 100;

const iso = (fecha: Date): string => fecha.toISOString();
const isoNula = (fecha: Date | null): string | null => (fecha === null ? null : iso(fecha));

const numOrNull = (v: string | number | null | undefined): number | null => (v == null ? null : Number(v));

/** Traduce una fila de `viaje` al contrato (Art. 4.4); `numeric` llega como texto. */
const aTrip = (fila: ViajeRow): TripItem => ({
  id: fila.id,
  passengerUserId: fila.pasajero_usuario_id,
  driverId: fila.conductor_id,
  originZoneId: fila.origen_zona_id,
  originZone: fila.origen_zona,
  origin: {
    lat: numOrNull(fila.origen_lat),
    lng: numOrNull(fila.origen_lng),
    address: fila.origen_direccion,
  },
  destinationZoneId: fila.destino_zona_id,
  destinationZone: fila.destino_zona,
  destination: {
    lat: numOrNull(fila.destino_lat),
    lng: numOrNull(fila.destino_lng),
    address: fila.destino_direccion,
  },
  category: CATEGORIA_API[fila.categoria_viaje],
  currency: fila.moneda,
  distanceKm: Number(fila.distancia_km),
  baseFare: Number(fila.tarifa_base),
  demandMultiplier: Number(fila.multiplicador_demanda),
  totalAmount: Number(fila.monto_total),
  status: ESTADO_API[fila.estado],
  cancelledBy: fila.cancelado_por === null ? null : CANCELADO_API[fila.cancelado_por],
  rating: fila.calificacion_viaje,
  requestedAt: iso(fila.fecha_solicitud),
  assignedAt: isoNula(fila.fecha_asignacion),
  startedAt: isoNula(fila.fecha_inicio),
  finishedAt: isoNula(fila.fecha_fin),
  cancelledAt: isoNula(fila.fecha_cancelacion),
  createdAt: iso(fila.fecha_solicitud),
  updatedAt: iso(fila.updated_at),
});

const firstRow = <T extends QueryResultRow>(result: QueryResult<T>): T => {
  const row = result.rows[0];
  if (row === undefined) throw new Error('Se esperaba una fila y no llegó ninguna');
  return row;
};

/** Códigos de PostgreSQL que se traducen a errores de dominio (FR-006). */
const codigoDe = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null
    ? (error as { code?: unknown }).code === undefined
      ? undefined
      : String((error as { code?: unknown }).code)
    : undefined;

/**
 * BO reflejable del subsistema Trips para la tabla `viaje` (spec 013).
 *
 * Constructor `(db, userContext)` y métodos en el prototipo (Art. 4.5). El
 * pasajero sale **siempre** de `userContext.usuarioId` (sub del JWT, Art. 1.3):
 * ningún `params` puede ampliar el alcance. Nunca borra filas (Art. 2.4).
 */
export class Viaje {
  private readonly db: Database;
  private readonly usuarioId: string;
  private readonly requestId: string;

  constructor(db: Database, userContext: UserContext) {
    this.db = db;
    this.usuarioId = userContext.usuarioId;
    this.requestId = userContext.requestId;
  }

  /** `REQUEST_TRIP`: alta de la solicitud con tarifa calculada en el servidor. */
  async solicitarViaje(input: SolicitarViajeInput): Promise<TripItem> {
    const categoria = input.categoria ?? 'STANDARD';
    const moneda = input.moneda ?? 'USD';

    const origen = await this.resolverZona(input.origenZonaId, input.origin, 'origen');
    const destino = await this.resolverZona(input.destinoZonaId, input.destination, 'destino');
    if (origen.id === destino.id) {
      throw ErrorNegocio.conflict('El origen y el destino deben ser distintos');
    }
    await this.exigirSinViajeActivo();

    const demandar = require('ContarSolicitudesPorZona');
    const conteo = await this.db.query<TotalRow>(
      demandar.sql,
      bind(demandar, { zonaId: origen.id }),
    );
    const tarifa = calcularTarifa({
      categoria: CATEGORIA_BD[categoria],
      moneda,
      distanciaKm: input.distanciaKm,
      solicitudesEnZona: conteo.rows[0]?.total ?? 0,
    });

    try {
      const insertar = require('InsertarViaje');
      const creado = await this.db.query<IdRow>(
        insertar.sql,
        bind(insertar, {
          pasajeroUsuarioId: this.usuarioId,
          origenZonaId: origen.id,
          destinoZonaId: destino.id,
          categoria: CATEGORIA_BD[categoria],
          moneda,
          distanciaKm: input.distanciaKm,
          tarifaBase: tarifa.tarifaBase,
          multiplicadorDemanda: tarifa.multiplicadorDemanda,
          montoTotal: tarifa.montoTotal,
          origenLat: input.origin?.lat ?? null,
          origenLng: input.origin?.lng ?? null,
          origenDireccion: input.origin?.address ?? input.origin?.label ?? null,
          destinoLat: input.destination?.lat ?? null,
          destinoLng: input.destination?.lng ?? null,
          destinoDireccion: input.destination?.address ?? input.destination?.label ?? null,
        }),
      );
      const trip = await this.leer(firstRow(creado).id);
      // El alta ya está confirmada: el evento es best-effort (AC-013, AC-017).
      emitTripEvent({
        event: 'trip.requested',
        tripId: trip.id,
        data: trip,
        requestId: this.requestId,
      });
      const asignado = await this.intentarDispatch(trip, categoria, origen.ciudad_id);
      return asignado ?? trip;
    } catch (error) {
      if (error instanceof ErrorNegocio) throw error;
      const codigo = codigoDe(error);
      if (codigo === '23503') throw ErrorNegocio.notFound('El pasajero o la zona no existe');
      if (codigo === '23505') throw ErrorNegocio.conflict('El pasajero ya tiene un viaje activo');
      throw error;
    }
  }

  /** `LIST_MY_TRIPS`: viajes propios paginados con filtro opcional de estado. */
  async listarMisViajes(input: ListarMisViajesInput = {}): Promise<ListarMisViajesData> {
    const page = input.page ?? 1;
    const pageSize = Math.min(input.pageSize ?? PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX);
    const desplazamiento = (page - 1) * pageSize;
    const estado = input.estado === undefined ? null : ESTADO_BD[input.estado];

    const listar = require('ListarViajesPasajero');
    const contar = require('ContarViajesPasajero');
    const [viajes, total] = await Promise.all([
      this.db.query<ViajeRow>(
        listar.sql,
        bind(listar, {
          pasajeroUsuarioId: this.usuarioId,
          estado,
          limite: pageSize,
          desplazamiento,
        }),
      ),
      this.db.query<TotalRow>(
        contar.sql,
        bind(contar, { pasajeroUsuarioId: this.usuarioId, estado }),
      ),
    ]);

    return {
      items: viajes.rows.map(aTrip),
      page,
      pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  /**
   * `LIST_MY_DRIVER_TRIPS`: viajes asignados al conductor del JWT. El
   * `conductorId` se resuelve por gRPC → `ObtenerConductorPorPersonaId`; ningún
   * parámetro puede ampliar el alcance (AC-005).
   */
  async listarViajesConductor(input: ListarMisViajesInput = {}): Promise<ListarMisViajesData> {
    const conductorId = await this.conductorDelJwt();
    const page = input.page ?? 1;
    const pageSize = Math.min(input.pageSize ?? PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX);
    const desplazamiento = (page - 1) * pageSize;
    const estado = input.estado === undefined ? null : ESTADO_BD[input.estado];

    const listar = require('ListarViajesConductor');
    const contar = require('ContarViajesConductor');
    const [viajes, total] = await Promise.all([
      this.db.query<ViajeRow>(
        listar.sql,
        bind(listar, { conductorId, estado, limite: pageSize, desplazamiento }),
      ),
      this.db.query<TotalRow>(contar.sql, bind(contar, { conductorId, estado })),
    ]);

    return {
      items: viajes.rows.map(aTrip),
      page,
      pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  /**
   * `START_TRIP`: `SOLICITADO → EN_CURSO`. Propiedad y estado se comprueban
   * antes de escribir; la guarda del `UPDATE` resuelve la carrera (0 filas →
   * 409). El evento se publica solo tras la escritura confirmada.
   */
  async iniciarViaje(input: ObtenerViajeInput): Promise<TripItem> {
    const conductorId = await this.conductorDelJwt();
    const actual = await this.leerParaConductor(input.tripId, conductorId);
    if (!puedeTransitar(ESTADO_BD[actual.status], 'EN_CURSO')) {
      throw ErrorNegocio.conflict('El viaje no se puede iniciar desde su estado actual');
    }

    const iniciar = require('IniciarViaje');
    const resultado = await this.db.query<ViajeRow>(
      iniciar.sql,
      bind(iniciar, { viajeId: input.tripId, conductorId }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.conflict('El viaje ya fue iniciado');

    const item = aTrip(fila);
    emitTripEvent({
      event: 'trip.started',
      tripId: item.id,
      data: item,
      requestId: this.requestId,
    });
    return item;
  }

  /**
   * `END_TRIP`: `EN_CURSO → COMPLETADO`, con las mismas guardas que
   * `iniciarViaje` y evento `trip.completed` posterior a la escritura.
   */
  async finalizarViaje(input: ObtenerViajeInput): Promise<TripItem> {
    const conductorId = await this.conductorDelJwt();
    const actual = await this.leerParaConductor(input.tripId, conductorId);
    if (!puedeTransitar(ESTADO_BD[actual.status], 'COMPLETADO')) {
      throw ErrorNegocio.conflict('El viaje no se puede finalizar desde su estado actual');
    }

    const finalizar = require('FinalizarViaje');
    const resultado = await this.db.query<ViajeRow>(
      finalizar.sql,
      bind(finalizar, { viajeId: input.tripId, conductorId }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.conflict('El viaje ya fue finalizado');

    const item = aTrip(fila);
    emitTripEvent({
      event: 'trip.completed',
      tripId: item.id,
      data: item,
      requestId: this.requestId,
    });
    return item;
  }

  /** `GET_TRIP`: detalle propio o `404` (sin revelar existencia ajena). */
  async obtenerViaje(input: ObtenerViajeInput): Promise<TripItem> {
    return this.leer(input.tripId);
  }

  /**
   * `CANCEL_TRIP`: primera transición ejecutable de la máquina
   * (`SOLICITADO → CANCELADO` por el pasajero). `EN_CURSO → CANCELADO` ya está
   * declarada pero `013` no la habilita (es de `014`); por eso se exige además
   * el origen `SOLICITADO`. Nunca `DELETE` (Art. 2.4).
   */
  async cancelarViaje(input: ObtenerViajeInput): Promise<TripItem> {
    const actual = await this.leer(input.tripId);
    const estado = ESTADO_BD[actual.status];
    if (estado !== 'SOLICITADO' || !puedeTransitar(estado, 'CANCELADO')) {
      throw ErrorNegocio.conflict('El viaje no se puede cancelar desde su estado actual');
    }

    const actualizar = require('ActualizarViajeCancelado');
    const cancelado = await this.db.query<IdRow>(
      actualizar.sql,
      bind(actualizar, {
        viajeId: input.tripId,
        pasajeroUsuarioId: this.usuarioId,
        motivo: 'PASAJERO',
      }),
    );
    if (cancelado.rowCount === 0) {
      throw ErrorNegocio.conflict('El viaje ya no se puede cancelar');
    }
    return this.leer(input.tripId);
  }

  /**
   * `CANCEL_TRIP_BY_DRIVER`: propiedad verificada en la lectura del conductor
   * (404 si es ajeno), baja lógica con `cancelado_por = CONDUCTOR` y evento.
   */
  async cancelarPorConductor(input: ObtenerViajeInput): Promise<TripItem> {
    const conductorId = await this.conductorDelJwt();
    const actual = await this.leerParaConductor(input.tripId, conductorId);
    this.exigirCancelable(actual);
    return this.ejecutarCancelacion(input.tripId, 'CONDUCTOR');
  }

  /**
   * `CANCEL_TRIP_BY_SYSTEM`: no exige propiedad (permiso de operación), pero sí
   * existencia (404). `reason` viaja solo en el evento, nunca en el SQL.
   */
  async cancelarPorSistema(input: CancelarPorSistemaInput): Promise<TripItem> {
    const actual = await this.leerCualquiera(input.tripId);
    this.exigirCancelable(actual);
    return this.ejecutarCancelacion(input.tripId, 'SISTEMA', input.reason);
  }

  /** Transición cancelable: solo desde `SOLICITADO` o `EN_CURSO` (409 si no). */
  private exigirCancelable(actual: TripItem): void {
    if (!puedeTransitar(ESTADO_BD[actual.status], 'CANCELADO')) {
      throw ErrorNegocio.conflict('El viaje no se puede cancelar desde su estado actual');
    }
  }

  /** Baja lógica (nunca `DELETE`) con guarda de carrera y evento posterior. */
  private async ejecutarCancelacion(
    viajeId: string,
    motivo: MotivoBd,
    reason?: string,
  ): Promise<TripItem> {
    const actualizar = require('ActualizarViajeCanceladoPor');
    const cancelado = await this.db.query<ViajeRow>(
      actualizar.sql,
      bind(actualizar, { viajeId, motivo, estados: ['SOLICITADO', 'EN_CURSO'] }),
    );
    const fila = cancelado.rows[0];
    if (fila === undefined) throw ErrorNegocio.conflict('El viaje ya no se puede cancelar');

    const item = aTrip(fila);
    emitTripEvent({
      event: 'trip.cancelled',
      tripId: item.id,
      data: item,
      requestId: this.requestId,
      ...(reason === undefined ? {} : { reason }),
    });
    return item;
  }

  /** Viaje asignado al conductor del JWT o `404` (propiedad en el `WHERE`). */
  private async leerParaConductor(tripId: string, conductorId: string): Promise<TripItem> {
    const consulta = require('ObtenerViajeParaConductor');
    const resultado = await this.db.query<ViajeRow>(
      consulta.sql,
      bind(consulta, { viajeId: tripId, conductorId }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('Viaje no encontrado');
    return aTrip(fila);
  }

  /** Conductor de la identidad del JWT (gRPC) o `404` (AC-005). */
  private async conductorDelJwt(): Promise<string> {
    const contexto = await requireIdentity().getUserContext(this.usuarioId);
    if (contexto === undefined || !contexto.found) {
      throw ErrorNegocio.notFound('El usuario no tiene un conductor');
    }
    const consulta = require('ObtenerConductorPorPersonaId');
    const resultado = await this.db.query<IdRow>(
      consulta.sql,
      bind(consulta, { personaId: contexto.personaId }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('El usuario no tiene un conductor');
    return fila.id;
  }

  /**
   * Auto-dispatch best-effort (014): una consulta SQL de candidatos y **un**
   * `GetPersonasContext` en lote para filtrar por ciudad (sin N+1, Art. 5.3).
   * Ningún fallo aquí revierte el alta: se avisa con `requestId` y se devuelve
   * el viaje `SOLICITADO` sin conductor (AC-004).
   */
  private async intentarDispatch(
    trip: TripItem,
    categoria: CategoriaApi,
    ciudadId: number,
  ): Promise<TripItem | undefined> {
    try {
      return await this.despachar(trip, categoria, ciudadId);
    } catch (error) {
      this.avisar('Auto-dispatch no completado', trip.id, error);
      return undefined;
    }
  }

  private async despachar(
    trip: TripItem,
    categoria: CategoriaApi,
    ciudadId: number,
  ): Promise<TripItem | undefined> {
    const buscar = require('BuscarConductoresCercanos');
    const candidatos = await this.db.query<CandidatoRow>(
      buscar.sql,
      bind(buscar, { tiposVehiculo: [...TIPOS_VEHICULO[categoria]] }),
    );
    if (candidatos.rows.length === 0) {
      this.avisar('Sin candidatos compatibles para el auto-dispatch', trip.id);
      return undefined;
    }

    const contextos = await requireIdentity().getPersonasContext(
      candidatos.rows.map((candidato) => candidato.persona_id),
    );
    const porPersona = new Map(contextos.map((contexto) => [contexto.personaId, contexto]));
    const elegido = candidatos.rows.find(
      (candidato) => porPersona.get(candidato.persona_id)?.ciudadId === ciudadId,
    );
    if (elegido === undefined) {
      this.avisar('Ningún candidato en la ciudad de origen', trip.id);
      return undefined;
    }

    const verificar = require('ObtenerConductorPorId');
    const conductor = await this.db.query<ConductorRow>(
      verificar.sql,
      bind(verificar, { conductorId: elegido.id }),
    );
    const fila = conductor.rows[0];
    if (fila === undefined || fila.activo === false || fila.disponible === false) {
      this.avisar('El candidato ya no está disponible', trip.id);
      return undefined;
    }

    const asignar = require('AsignarConductorViaje');
    const asignado = await this.db.query<IdRow>(
      asignar.sql,
      bind(asignar, { viajeId: trip.id, conductorId: elegido.id }),
    );
    if (asignado.rowCount === 0) {
      this.avisar('Carrera perdida al asignar el conductor', trip.id);
      return undefined;
    }

    const final = await this.leer(trip.id);
    emitTripEvent({
      event: 'trip.assigned',
      tripId: final.id,
      data: final,
      requestId: this.requestId,
    });
    return final;
  }

  /** Aviso operativo con `requestId` y `tripId`, sin tokens (NFR-005). */
  private avisar(mensaje: string, tripId: string, error?: unknown): void {
    boWarn(mensaje, {
      requestId: this.requestId,
      tripId,
      ...(error === undefined ? {} : { err: error }),
    });
  }

  /** Zona existente y activa, o `404`/`409` (FR-005, FR-006). */
  private async exigirZonaActiva(zonaId: number): Promise<ZonaRow> {
    const query = require('ObtenerZonaPorId');
    const resultado = await this.db.query<ZonaRow>(query.sql, bind(query, { zonaId }));
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('La zona indicada no existe');
    if (fila.activo === false) throw ErrorNegocio.conflict('La zona indicada está inactiva');
    return fila;
  }

  /**
   * Resuelve la zona de servicio para una ubicación. Acepta zona explícita (compat) o
   * coordenadas; con coordenadas selecciona la zona activa con lat/lng más cercana.
   */
  private async resolverZona(
    zonaId: number | undefined,
    location: TripLocationInput | undefined,
    label: 'origen' | 'destino',
  ): Promise<ZonaRow> {
    if (zonaId !== undefined) return this.exigirZonaActiva(zonaId);
    if (location === undefined) {
      throw ErrorNegocio.conflict(`Debes indicar ${label}ZonaId o ${label} con coordenadas`);
    }
    const listar = require('ListarZonas');
    const zonas = await this.db.query<ZonaRow>(
      listar.sql,
      bind(listar, { ciudadId: null, activo: true, limite: 500, desplazamiento: 0 }),
    );
    let best: ZonaRow | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const z of zonas.rows) {
      if (z.lat === null || z.lng === null) continue;
      const lat = Number(z.lat);
      const lng = Number(z.lng);
      const d = Math.hypot(lat - location.lat, lng - location.lng);
      if (d < bestDist) {
        bestDist = d;
        best = z;
      }
    }
    if (best === undefined) {
      throw ErrorNegocio.conflict(`No hay zonas de servicio con coordenadas para ${label}`);
    }
    // ~0.12 grados ~ 13km; evita asignar zonas lejanas.
    if (bestDist > 0.12) {
      throw ErrorNegocio.conflict(`La ubicación de ${label} está fuera del área de servicio`);
    }
    return best;
  }

  /** Sin viaje `SOLICITADO`/`EN_CURSO` del pasajero del JWT, o `409` (FR-006). */
  private async exigirSinViajeActivo(): Promise<void> {
    const query = require('ExisteViajeActivoPasajero');
    const resultado = await this.db.query<IdRow>(
      query.sql,
      bind(query, { pasajeroUsuarioId: this.usuarioId }),
    );
    if (resultado.rowCount !== 0) {
      throw ErrorNegocio.conflict('El pasajero ya tiene un viaje activo');
    }
  }

  /** Viaje propio por id o `404` (la propiedad va en el `WHERE`, FR-008). */
  private async leer(tripId: string): Promise<TripItem> {
    return this.leerCon(this.db, tripId);
  }

  /** Operación: el permiso sustituye a la propiedad del pasajero (plan 014). */
  private async leerCualquiera(tripId: string): Promise<TripItem> {
    return this.leerCon(this.db, tripId, true);
  }

  private async leerCon(
    cliente: Consultador,
    tripId: string,
    sinPropiedad = false,
  ): Promise<TripItem> {
    const query = require('ObtenerViajePorId');
    const resultado = await cliente.query<ViajeRow>(
      query.sql,
      bind(query, {
        viajeId: tripId,
        pasajeroUsuarioId: sinPropiedad ? null : this.usuarioId,
      }),
    );
    const fila = resultado.rows[0];
    if (fila === undefined) throw ErrorNegocio.notFound('Viaje no encontrado');
    return aTrip(fila);
  }
}
