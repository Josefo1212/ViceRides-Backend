import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TripItem } from '../../src/bo/Trips/Viaje.js';
import {
  createEventBus,
  emitTripEvent,
  setEventPublisher,
  type TripEvent,
  type TripEventInput,
} from '../../src/lib/events.js';
import type { Logger } from '../../src/lib/logger.js';

const TRIP: TripItem = {
  id: 'trip-1',
  passengerUserId: 'user-1',
  driverId: 'driver-1',
  originZoneId: 1,
  originZone: 'Centro',
  destinationZoneId: 2,
  destinationZone: 'Sambil',
  category: 'STANDARD',
  currency: 'USD',
  distanceKm: 8.5,
  baseFare: 5,
  demandMultiplier: 1,
  totalAmount: 5,
  status: 'REQUESTED',
  cancelledBy: null,
  rating: null,
  requestedAt: '2026-11-21T20:00:00.000Z',
  assignedAt: null,
  startedAt: null,
  finishedAt: null,
  cancelledAt: null,
  createdAt: '2026-11-21T20:00:00.000Z',
  updatedAt: '2026-11-21T20:00:00.000Z',
};

const INPUT: TripEventInput = {
  event: 'trip.requested',
  tripId: TRIP.id,
  data: TRIP,
  requestId: 'req-1',
};

afterEach(() => {
  setEventPublisher(undefined);
});

describe('lib/events — bus efímero de eventos de viaje', () => {
  it('AC-013: el envelope lleva event, tripId, data, at ISO y requestId', () => {
    const bus = createEventBus();
    const recibidos: TripEvent[] = [];
    bus.subscribe('trip:trip-1', (evento) => void recibidos.push(evento));

    bus.emit(INPUT);
    bus.emit({ ...INPUT, event: 'trip.cancelled', reason: 'Incidente' });

    expect(recibidos).toHaveLength(2);
    expect(recibidos[0]).toMatchObject(INPUT);
    expect(new Date(recibidos[0]!.at).toISOString()).toBe(recibidos[0]!.at);
    expect(recibidos[1]!.reason).toBe('Incidente');
  });

  it('AC-015: publica solo en las salas del viaje (user/driver/trip), sin cross-user', () => {
    const bus = createEventBus();
    const user = vi.fn();
    const driver = vi.fn();
    const trip = vi.fn();
    const otro = vi.fn();
    bus.subscribe('user:user-1', user);
    bus.subscribe('driver:driver-1', driver);
    bus.subscribe('trip:trip-1', trip);
    bus.subscribe('user:user-2', otro);

    bus.emit(INPUT);
    expect(user).toHaveBeenCalledTimes(1);
    expect(driver).toHaveBeenCalledTimes(1);
    expect(trip).toHaveBeenCalledTimes(1);
    expect(otro).not.toHaveBeenCalled();

    bus.emit({ ...INPUT, data: { ...TRIP, driverId: null } });
    expect(user).toHaveBeenCalledTimes(2);
    expect(driver).toHaveBeenCalledTimes(1);
    expect(trip).toHaveBeenCalledTimes(2);
  });

  it('AC-017: unsubscribe deja de entregar eventos y las salas solo tienen prefijo conocido', () => {
    const bus = createEventBus();
    const listener = vi.fn();
    const unsubscribe = bus.subscribe('user:user-1', listener);
    unsubscribe();
    bus.emit(INPUT);
    expect(listener).not.toHaveBeenCalled();
    expect(() => bus.subscribe('admin:*', listener)).toThrow();
  });

  it('AC-017: un listener que falla no impide la entrega a los demás', () => {
    const errores: unknown[][] = [];
    const logger = { error: (...args: unknown[]) => void errores.push(args) } as unknown as Logger;
    const bus = createEventBus({ logger });
    bus.subscribe('user:user-1', () => {
      throw new Error('socket roto');
    });
    const sano = vi.fn();
    bus.subscribe('trip:trip-1', sano);

    bus.emit(INPUT);
    expect(sano).toHaveBeenCalledTimes(1);
    expect(errores).toHaveLength(1);
  });
});

describe('lib/events — puerto del BO', () => {
  it('AC-013: sin publicador cableado no falla (BO usable en pruebas unitarias)', () => {
    expect(() => emitTripEvent(INPUT)).not.toThrow();
  });

  it('AC-017: un fallo del publicador NO se propaga a la escritura en BD', () => {
    const errores: { requestId?: string; tripId?: string }[] = [];
    const logger = {
      error: (campos: { requestId?: string; tripId?: string }) => void errores.push(campos),
    } as unknown as Logger;
    setEventPublisher(
      {
        emit: () => {
          throw new Error('bus caído');
        },
      },
      logger,
    );

    // La BD ya confirmó la escritura: el evento es best-effort y no la revierte.
    expect(() => emitTripEvent(INPUT)).not.toThrow();
    expect(errores).toEqual([expect.objectContaining({ requestId: 'req-1', tripId: 'trip-1' })]);
  });
});
