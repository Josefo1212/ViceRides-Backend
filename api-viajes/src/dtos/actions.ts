import { z } from 'zod';

/**
 * Registro de esquemas Zod por `action` (Art. 3.6).
 *
 * Cada `action` pública DEBE tener aquí su esquema; una `action` sin esquema NO
 * se ejecuta (`validate` responde `500 INTERNAL_ERROR`).
 */
/** Tipos de vehículo aceptados por la API (Art. 4.4). */
const VEHICLE_TYPE = z.enum(['CAR', 'MOTORCYCLE', 'PICKUP']);

/** Enums del contrato de viaje, en inglés `camelCase` (Art. 4.4). */
const TRIP_CATEGORY = z.enum(['MOTO', 'STANDARD', 'EXECUTIVE']);
const TRIP_CURRENCY = z.enum(['USD', 'VES', 'USDT']);
const TRIP_STATUS = z.enum(['REQUESTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);

/** Métodos de pago del contrato 015 (enum `metodo_pago_enum`, Art. 4.4). */
const PAYMENT_METHOD = z.enum(['PAGO_MOVIL', 'ZELLE', 'EFECTIVO', 'TARJETA', 'BINANCE_PAY']);

/** Decimal exacto como cadena: hasta 4 decimales (NUMERIC, NFR-001). */
const PAYMENT_RATE = z.string().regex(/^\d+(\.\d{1,4})?$/);

/** Distancia en km: > 0, ≤ 500 y como máximo dos decimales (FR-012). */
const DISTANCIA_KM = z
  .number()
  .positive()
  .max(500)
  .refine((valor) => Math.abs(valor * 100 - Math.round(valor * 100)) < 1e-9, {
    message: 'distanciaKm admite como máximo dos decimales',
  });

export const actionSchemas = {
  /** Contexto de sesión del usuario autenticado (BO `Trips.Contexto.miContexto`). */
  GET_MY_CONTEXT: z.strictObject({}),

  /** Listado paginado de zonas con filtros opcionales (BO `Trips.Zona.listarZonas`). */
  LIST_ZONES: z.strictObject({
    cityId: z.int().positive().optional(),
    isActive: z.boolean().optional(),
    page: z.int().positive().max(100_000).optional(),
    pageSize: z.int().positive().max(100).optional(),
  }),

  /** Alta de una zona en una ciudad (BO `Trips.Zona.crearZona`). */
  CREATE_ZONE: z.strictObject({
    cityId: z.int().positive(),
    name: z.string().trim().min(1).max(80),
  }),

  /** Renombra una zona (BO `Trips.Zona.editarZona`). */
  EDIT_ZONE: z.strictObject({
    zoneId: z.int().positive(),
    name: z.string().trim().min(1).max(80),
  }),

  /** Activa o desactiva una zona, baja lógica (BO `Trips.Zona.cambiarEstadoZona`). */
  SET_ZONE_ACTIVE: z.strictObject({
    zoneId: z.int().positive(),
    isActive: z.boolean(),
  }),

  /** Listado paginado de conductores con filtros opcionales (BO `Fleet.Conductor.listarConductores`). */
  LIST_DRIVERS: z.strictObject({
    isActive: z.boolean().optional(),
    isAvailable: z.boolean().optional(),
    vehicleType: VEHICLE_TYPE.optional(),
    page: z.int().positive().max(100_000).optional(),
    pageSize: z.int().positive().max(100).optional(),
  }),

  /** Alta de un conductor para un usuario existente (BO `Fleet.Conductor.crearConductor`). */
  CREATE_DRIVER: z.strictObject({
    userId: z.uuid(),
    license: z.string().trim().min(1).max(30),
  }),

  /** Edita la licencia o la disponibilidad de un conductor (BO `Fleet.Conductor.editarConductor`). */
  EDIT_DRIVER: z.strictObject({
    driverId: z.uuid(),
    license: z.string().trim().min(1).max(30).optional(),
    isAvailable: z.boolean().optional(),
  }),

  /** Activa o desactiva un conductor, baja lógica (BO `Fleet.Conductor.cambiarEstadoConductor`). */
  SET_DRIVER_ACTIVE: z.strictObject({
    driverId: z.uuid(),
    isActive: z.boolean(),
  }),

  /** Alta del vehículo 1:1 de un conductor (BO `Fleet.Vehiculo.crearVehiculo`). */
  CREATE_VEHICLE: z.strictObject({
    driverId: z.uuid(),
    brand: z.string().trim().min(1).max(40),
    model: z.string().trim().min(1).max(50),
    year: z.int().min(1980).max(2100),
    plate: z.string().trim().min(1).max(15),
    color: z.string().trim().min(1).max(30),
    vehicleType: VEHICLE_TYPE,
  }),

  /** Edita los datos del vehículo de un conductor (BO `Fleet.Vehiculo.editarVehiculo`). */
  EDIT_VEHICLE: z.strictObject({
    vehicleId: z.uuid(),
    brand: z.string().trim().min(1).max(40).optional(),
    model: z.string().trim().min(1).max(50).optional(),
    year: z.int().min(1980).max(2100).optional(),
    plate: z.string().trim().min(1).max(15).optional(),
    color: z.string().trim().min(1).max(30).optional(),
    vehicleType: VEHICLE_TYPE.optional(),
  }),

  /** Activa o desactiva un vehículo, baja lógica (BO `Fleet.Vehiculo.cambiarEstadoVehiculo`). */
  SET_VEHICLE_ACTIVE: z.strictObject({
    vehicleId: z.uuid(),
    isActive: z.boolean(),
  }),

  /** Alta de una solicitud de viaje (BO `Trips.Viaje.solicitarViaje`). */
  REQUEST_TRIP: z
    .object({
      origenZonaId: z.int().positive().optional(),
      destinoZonaId: z.int().positive().optional(),
      origin: z
        .object({
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
          address: z.string().trim().max(255).optional(),
          label: z.string().trim().max(255).optional(),
          placeId: z.string().trim().max(255).optional(),
        })
        .strict()
        .optional(),
      destination: z
        .object({
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
          address: z.string().trim().max(255).optional(),
          label: z.string().trim().max(255).optional(),
          placeId: z.string().trim().max(255).optional(),
        })
        .strict()
        .optional(),
      categoria: TRIP_CATEGORY.optional(),
      moneda: TRIP_CURRENCY.optional(),
      distanciaKm: DISTANCIA_KM,
    })
    .strict()
    .superRefine((valor, ctx) => {
      const hasOrigin = valor.origenZonaId !== undefined || valor.origin !== undefined;
      const hasDestination = valor.destinoZonaId !== undefined || valor.destination !== undefined;
      if (!hasOrigin) ctx.addIssue({ code: 'custom', message: 'origenZonaId u origin requerido' });
      if (!hasDestination) ctx.addIssue({ code: 'custom', message: 'destinoZonaId o destination requerido' });
      if (
        valor.origenZonaId !== undefined &&
        valor.destinoZonaId !== undefined &&
        valor.origenZonaId === valor.destinoZonaId
      ) {
        ctx.addIssue({ code: 'custom', message: 'origenZonaId y destinoZonaId deben ser distintos' });
      }
    }),

  /** Viajes propios paginados (BO `Trips.Viaje.listarMisViajes`). */
  LIST_MY_TRIPS: z.strictObject({
    estado: TRIP_STATUS.optional(),
    page: z.int().positive().max(100_000).optional(),
    pageSize: z.int().positive().max(100).optional(),
  }),

  /** Detalle de un viaje propio (BO `Trips.Viaje.obtenerViaje`). */
  GET_TRIP: z.strictObject({ tripId: z.uuid() }),

  /** Cancelación por el pasajero (BO `Trips.Viaje.cancelarViaje`). */
  CANCEL_TRIP: z.strictObject({ tripId: z.uuid() }),

  /** Viajes asignados al conductor del JWT (BO `Trips.Viaje.listarViajesConductor`). */
  LIST_MY_DRIVER_TRIPS: z.strictObject({
    estado: TRIP_STATUS.optional(),
    page: z.int().min(1).max(1000).default(1),
    pageSize: z.int().min(1).max(100).default(20),
  }),

  /** Inicia un viaje SOLICITADO asignado al conductor (BO `Trips.Viaje.iniciarViaje`). */
  START_TRIP: z.strictObject({ tripId: z.uuid() }),

  /** Finaliza un viaje EN_CURSO asignado al conductor (BO `Trips.Viaje.finalizarViaje`). */
  END_TRIP: z.strictObject({ tripId: z.uuid() }),

  /** Cancelación por el conductor (BO `Trips.Viaje.cancelarPorConductor`). */
  CANCEL_TRIP_BY_DRIVER: z.strictObject({ tripId: z.uuid() }),

  /**
   * Cancelación por operación (BO `Trips.Viaje.cancelarPorSistema`). `reason` es
   * solo informativo del evento WS: no existe columna en `viaje` y nunca viaja
   * al SQL (Art. 2.4, contrato `014`).
   */
  CANCEL_TRIP_BY_SYSTEM: z.strictObject({
    tripId: z.uuid(),
    reason: z.string().max(200).optional(),
  }),

  /** Alta de pago en PENDIENTE (BO `Trips.Pago.crearPago`, spec 015). */
  CREATE_PAYMENT: z
    .strictObject({
      tripId: z.uuid(),
      method: PAYMENT_METHOD,
      currency: TRIP_CURRENCY.optional(),
      tasaCambio: PAYMENT_RATE.optional(),
      referencia: z.string().min(1).max(60).optional(),
    })
    .refine((p) => p.method === 'EFECTIVO' || (p.referencia?.length ?? 0) > 0, {
      message: 'REFERENCIA_REQUERIDA',
    })
    .refine((p) => p.currency !== 'VES' || p.tasaCambio !== undefined, {
      message: 'TASA_CAMBIO_REQUERIDA',
    }),

  /** Pagos propios paginados (BO `Trips.Pago.listarMisPagos`). */
  LIST_MY_PAYMENTS: z.strictObject({
    page: z.number().int().min(1).max(1000).default(1),
    pageSize: z.number().int().min(1).max(100).default(20),
  }),

  /** Detalle de un pago propio (BO `Trips.Pago.obtenerPago`). */
  GET_PAYMENT: z.strictObject({ paymentId: z.uuid() }),

  /** Cierre atómico a APROBADO (BO `Trips.Pago.confirmarPago`). */
  CONFIRM_PAYMENT: z.strictObject({ paymentId: z.uuid() }),

  /**
   * Cierre a RECHAZADO (BO `Trips.Pago.rechazarPago`). `reason` se ecoa en la
   * respuesta: no existe columna en `pago_viaje` y nunca llega al SQL.
   */
  REJECT_PAYMENT: z.strictObject({
    paymentId: z.uuid(),
    reason: z.string().max(200).optional(),
  }),

  /** Alta terminal de la nota del pasajero (BO `Trips.Calificacion.calificarViaje`). */
  RATE_TRIP: z.strictObject({
    tripId: z.uuid(),
    rating: z.number().int().min(1).max(5),
  }),

  /** Notas propias paginadas (BO `Trips.Calificacion.listarMisCalificaciones`). */
  LIST_MY_RATINGS: z.strictObject({
    page: z.number().int().min(1).max(1000).default(1),
    pageSize: z.number().int().min(1).max(100).default(20),
  }),

  /** Caché agregada del conductor (BO `Trips.Calificacion.obtenerCalificacionConductor`). */
  GET_DRIVER_RATING: z.strictObject({ driverId: z.uuid() }),
} as const;

export type ActionName = keyof typeof actionSchemas;

const REGISTRY: Record<string, z.ZodType> = actionSchemas;

/** Esquema de una `action`, o `undefined` si no está registrada. */
export const schemaFor = (action: string): z.ZodType | undefined => REGISTRY[action];
