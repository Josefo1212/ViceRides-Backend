import type { TripItem } from '../bo/Trips/Viaje.js';
import type { Logger } from './logger.js';

/**
 * Eventos del ciclo de viaje (spec 014). Viven en `lib/` (transversal) para que
 * los BO los publiquen sin importar `routes/` ni `ws/` (Art. 5.2). El bus es
 * efímero: sin persistencia, sin replay y sin suscripción arbitraria del cliente.
 */

/** Nombres cerrados del contrato WS (art. 3 del contrato `ws-events.md`). */
export type TripEventName =
  'trip.requested' | 'trip.assigned' | 'trip.started' | 'trip.completed' | 'trip.cancelled';

/** Entrada que el BO publica; el bus añade `at` (ISO-8601). */
export interface TripEventInput {
  readonly event: TripEventName;
  readonly tripId: string;
  readonly data: TripItem;
  readonly requestId: string;
  /** Solo en el evento: nunca se envía al SQL ni al DW (Art. 2.4). */
  readonly reason?: string;
}

/** Envelope entregado a los suscriptores. */
export interface TripEvent extends TripEventInput {
  readonly at: string;
}

/** Puerto que usa el BO; `emit` es best-effort y nunca revierte la BD. */
export interface EventPublisher {
  emit(input: TripEventInput): void;
}

/** Salas derivadas de la identidad del token; el cliente no elige ninguna. */
export type EventRoom = `user:${string}` | `driver:${string}` | `trip:${string}`;

export interface EventBus extends EventPublisher {
  subscribe(room: EventRoom, listener: (event: TripEvent) => void): () => void;
}

const PREFIJOS = ['user:', 'driver:', 'trip:'] as const;

interface Suscripcion {
  readonly room: EventRoom;
  readonly listener: (event: TripEvent) => void;
}

/**
 * Bus en RAM. `emit` construye el envelope y entrega **una sola vez** por sala
 * permitida: `user:<pasajero>`, `driver:<conductor>` (si hay conductor) y
 * `trip:<id>`. Un listener defectuoso se aísla con un `try/catch` y se registra
 * con `requestId` (sin tokens).
 */
export const createEventBus = (options: { readonly logger?: Logger } = {}): EventBus => {
  const suscripciones = new Set<Suscripcion>();

  const subscribe = (room: EventRoom, listener: (event: TripEvent) => void): (() => void) => {
    if (
      !PREFIJOS.some((prefijo) => room.startsWith(prefijo)) ||
      room.slice(room.indexOf(':') + 1).length === 0
    ) {
      throw new Error(`Sala de eventos no permitida: ${room}`);
    }
    const suscripcion: Suscripcion = { room, listener };
    suscripciones.add(suscripcion);
    return () => {
      suscripciones.delete(suscripcion);
    };
  };

  const emit = (input: TripEventInput): void => {
    const evento: TripEvent = { ...input, at: new Date().toISOString() };
    const salas: EventRoom[] = [
      `user:${input.data.passengerUserId}`,
      ...(input.data.driverId === null ? [] : [`driver:${input.data.driverId}` as EventRoom]),
      `trip:${input.tripId}`,
    ];
    for (const suscripcion of suscripciones) {
      if (!salas.includes(suscripcion.room)) continue;
      try {
        suscripcion.listener(evento);
      } catch (error) {
        options.logger?.error(
          { err: error, requestId: input.requestId, room: suscripcion.room },
          'fallo al entregar evento de viaje',
        );
      }
    }
  };

  return { emit, subscribe };
};

let publisher: EventPublisher | undefined;
let logger: Logger | undefined;

/** Cablea el publicador del composition root (o lo limpia en las pruebas). */
export const setEventPublisher = (next: EventPublisher | undefined, log?: Logger): void => {
  publisher = next;
  logger = log;
};

/**
 * Publica un evento tras la escritura confirmada. Nunca lanza: un fallo del
 * publicador es best-effort y no revierte la transacción (AC-017); se registra
 * con `requestId`/`tripId`, sin tokens. Sin publicador cableado no hace nada,
 * de modo que los BO siguen siendo instanciables en pruebas unitarias.
 */
export const emitTripEvent = (input: TripEventInput): void => {
  try {
    publisher?.emit(input);
  } catch (error) {
    logger?.error(
      { err: error, requestId: input.requestId, tripId: input.tripId },
      'fallo al publicar evento de viaje',
    );
  }
};
