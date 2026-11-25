import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  bind,
  loadQueryCatalog,
  parseQueryCatalog,
  requireQuery,
} from '../../src/bo/Trips/loader.js';
import {
  loadQueryCatalog as fleetLoadQueryCatalog,
  parseQueryCatalog as parseFleetCatalog,
  requireQuery as fleetRequireQuery,
} from '../../src/bo/Fleet/loader.js';

/**
 * FR-002: `bo/Trips/loader.ts` carga y valida el catálogo del subsistema con Zod
 * (Art. 2.5). Es la copia del patrón de `auth-service`; aquí se prueba el
 * comportamiento genérico (el `queries.yaml` real se valida en T-002).
 */
describe('bo/Trips/loader', () => {
  it('acepta un catálogo vacío', () => {
    expect(parseQueryCatalog('')).toEqual({});
  });

  it('valida una consulta con parámetros y descripción opcional', () => {
    const catalog = parseQueryCatalog(
      'ObtenerZona:\n  description: "por id"\n  sql: "SELECT 1 WHERE id = $1"\n  params: [id]\n',
    );
    expect(catalog.ObtenerZona?.sql).toContain('SELECT 1');
    expect(catalog.ObtenerZona?.params).toEqual(['id']);
    expect(catalog.ObtenerZona?.description).toBe('por id');
  });

  it('rechaza un catálogo con forma inválida', () => {
    expect(() => parseQueryCatalog('Rota:\n  params: [id]\n')).toThrowError();
  });

  it('rechaza un $n que no cuadra con params', () => {
    expect(() =>
      parseQueryCatalog('Mala:\n  sql: "SELECT 1 WHERE id = $2"\n  params: [id]\n'),
    ).toThrowError(/Mala/);
    expect(() =>
      parseQueryCatalog('Mala:\n  sql: "SELECT 1 WHERE id = $1 AND x = $2"\n  params: [id]\n'),
    ).toThrowError(/Mala/);
  });

  it('bind ordena los valores por el nombre declarado y falla si falta uno', () => {
    const catalog = parseQueryCatalog(
      'Inserta:\n  sql: "INSERT INTO t (a, b) VALUES ($1, $2)"\n  params: [a, b]\n',
    );
    const definition = catalog.Inserta;
    expect(definition).toBeDefined();
    expect(bind(definition!, { b: 2, a: 1 })).toEqual([1, 2]);
    expect(() => bind(definition!, { a: 1 })).toThrowError(/b/);
  });

  it('requireQuery devuelve la definición o falla si falta', () => {
    const catalog = parseQueryCatalog('Uno:\n  sql: "SELECT 1"\n');
    expect(requireQuery(catalog, 'Uno').sql).toBe('SELECT 1');
    expect(() => requireQuery(catalog, 'Dos')).toThrowError(/Dos/);
  });

  it('loadQueryCatalog lee y valida un archivo del disco', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vr-loader-'));
    const file = join(dir, 'queries.yaml');
    writeFileSync(file, 'Uno:\n  sql: "SELECT 1 WHERE id = $1"\n  params: [id]\n');
    try {
      const catalog = loadQueryCatalog(file);
      expect(catalog.Uno?.params).toEqual(['id']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const TRIPS_QUERIES = fileURLToPath(new URL('../../src/bo/Trips/queries.yaml', import.meta.url));

describe('bo/Fleet/loader', () => {
  it('valida un catálogo igual que el de Trips (copia por subsistema)', () => {
    const catalog = parseFleetCatalog(
      'ObtenerVehiculo:\n  sql: "SELECT 1 WHERE id = $1"\n  params: [id]\n',
    );
    expect(catalog.ObtenerVehiculo?.params).toEqual(['id']);
  });

  it('rechaza un $n que no cuadra con params', () => {
    expect(() =>
      parseFleetCatalog('Mala:\n  sql: "SELECT 1 WHERE id = $2"\n  params: [id]\n'),
    ).toThrowError(/Mala/);
  });

  it('requireQuery nombra el catálogo de Fleet', () => {
    expect(() => fleetRequireQuery(parseFleetCatalog(''), 'Ausente')).toThrowError(/Fleet/);
  });
});

describe('bo/Trips/queries.yaml', () => {
  it('FR-002: es válido y contiene las 38 consultas de Trips (011 + 013 + 014 + 015 + 016)', () => {
    const catalog = loadQueryCatalog(TRIPS_QUERIES);
    expect(Object.keys(catalog)).toEqual(
      expect.arrayContaining([
        'ListarZonas',
        'ContarZonas',
        'ObtenerZonaPorId',
        'ObtenerCiudadPorId',
        'ExisteOtraZonaConNombre',
        'InsertarZona',
        'ActualizarZona',
        'ActualizarZonaActivo',
        'ContarSolicitudesPorZona',
        'ExisteViajeActivoPasajero',
        'InsertarViaje',
        'ObtenerViajePorId',
        'ListarViajesPasajero',
        'ContarViajesPasajero',
        'ActualizarViajeCancelado',
        'ObtenerConductorPorPersonaId',
        'BuscarConductoresCercanos',
        'ObtenerConductorPorId',
        'AsignarConductorViaje',
        'ListarViajesConductor',
        'ContarViajesConductor',
        'ObtenerViajeParaConductor',
        'IniciarViaje',
        'FinalizarViaje',
        'ActualizarViajeCanceladoPor',
        'ObtenerViajeParaPago',
        'ObtenerPagoPorIdempotencia',
        'InsertarPago',
        'ObtenerPagoPorId',
        'ListarPagosPasajero',
        'ContarPagosPasajero',
        'ActualizarPagoEstado',
        'ObtenerViajeParaCalificacion',
        'ActualizarCalificacionViaje',
        'BloquearConductor',
        'ActualizarConductorCalificacion',
        'ListarCalificacionesPasajero',
        'ContarCalificacionesPasajero',
      ]),
    );
    expect(Object.keys(catalog)).toHaveLength(38);
  });

  it('FR-002: los filtros opcionales usan casts de enum y la cancelación avanza updated_at', () => {
    const catalog = loadQueryCatalog(TRIPS_QUERIES);
    expect(catalog.ListarViajesPasajero?.sql).toContain('$2::estado_viaje_enum IS NULL');
    expect(catalog.ContarViajesPasajero?.params).toEqual(['pasajeroUsuarioId', 'estado']);
    expect(catalog.ActualizarViajeCancelado?.sql).toContain('updated_at = now()');
    expect(catalog.ActualizarViajeCancelado?.sql).toContain("estado = 'SOLICITADO'");
  });

  it('AC-018: el dispatch consulta una sola vez, con límite y sin leer persona/usuario', () => {
    const catalog = loadQueryCatalog(TRIPS_QUERIES);
    const candidatos = catalog.BuscarConductoresCercanos;
    expect(candidatos?.params).toEqual(['tiposVehiculo']);
    expect(candidatos?.sql).toContain('ANY($1::tipo_vehiculo_enum[])');
    expect(candidatos?.sql).toContain('NOT EXISTS');
    expect(candidatos?.sql).toContain('LIMIT 50');
    expect(candidatos?.sql).toContain('calificacion_promedio DESC');
    const porPersona = catalog.ObtenerConductorPorPersonaId;
    expect(porPersona?.params).toEqual(['personaId']);
    expect(porPersona?.sql).not.toContain('FROM persona');
  });

  it('AC-018: todas las escrituras de 014 llevan guarda de estado y updated_at', () => {
    const catalog = loadQueryCatalog(TRIPS_QUERIES);
    expect(catalog.AsignarConductorViaje?.sql).toContain('fecha_asignacion = now()');
    expect(catalog.AsignarConductorViaje?.sql).toContain('conductor_id IS NULL');
    expect(catalog.IniciarViaje?.sql).toContain('fecha_inicio = now()');
    expect(catalog.IniciarViaje?.sql).toContain("estado = 'SOLICITADO'");
    expect(catalog.FinalizarViaje?.sql).toContain('fecha_fin = now()');
    expect(catalog.FinalizarViaje?.sql).toContain("estado = 'EN_CURSO'");
    expect(catalog.ActualizarViajeCanceladoPor?.params).toEqual(['viajeId', 'motivo', 'estados']);
    expect(catalog.ActualizarViajeCanceladoPor?.sql).toContain('ANY($3::estado_viaje_enum[])');
    for (const nombre of [
      'AsignarConductorViaje',
      'IniciarViaje',
      'FinalizarViaje',
      'ActualizarViajeCanceladoPor',
    ]) {
      expect(catalog[nombre]?.sql, nombre).toContain('updated_at = now()');
      expect(catalog[nombre]?.sql.toUpperCase(), nombre).not.toContain('DELETE');
    }
  });

  it('AC-005: el listado del conductor filtra siempre por su conductorId del JWT', () => {
    const catalog = loadQueryCatalog(TRIPS_QUERIES);
    expect(catalog.ListarViajesConductor?.params).toEqual([
      'conductorId',
      'estado',
      'limite',
      'desplazamiento',
    ]);
    expect(catalog.ListarViajesConductor?.sql).toContain('v.conductor_id = $1::uuid');
    expect(catalog.ListarViajesConductor?.sql).toContain('$2::estado_viaje_enum IS NULL');
    expect(catalog.ContarViajesConductor?.params).toEqual(['conductorId', 'estado']);
    expect(catalog.ObtenerViajeParaConductor?.params).toEqual(['viajeId', 'conductorId']);
  });

  it('AC-017/AC-021: las consultas de pago filtran por propietario, usan casts y avanzan updated_at', () => {
    const catalog = loadQueryCatalog(TRIPS_QUERIES);
    expect(catalog.ObtenerViajeParaPago?.params).toEqual(['viajeId', 'pasajeroUsuarioId']);
    expect(catalog.ObtenerViajeParaPago?.sql).toContain("estado = 'COMPLETADO'");
    expect(catalog.ObtenerPagoPorIdempotencia?.params).toEqual(['idempotencyKey']);
    expect(catalog.ObtenerPagoPorIdempotencia?.sql).toContain('JOIN viaje');
    expect(catalog.InsertarPago?.params).toEqual([
      'viajeId',
      'metodo',
      'moneda',
      'tasaCambio',
      'referencia',
      'montoPagado',
      'idempotencyKey',
    ]);
    expect(catalog.InsertarPago?.sql).toContain('$2::metodo_pago_enum');
    expect(catalog.InsertarPago?.sql).toContain('$3::moneda_enum');
    expect(catalog.InsertarPago?.sql).toContain('idempotency_key');
    expect(catalog.InsertarPago?.sql).toContain("'PENDIENTE'");
    expect(catalog.ObtenerPagoPorId?.sql).toContain('$2::uuid IS NULL');
    expect(catalog.ListarPagosPasajero?.params).toEqual([
      'pasajeroUsuarioId',
      'limite',
      'desplazamiento',
    ]);
    expect(catalog.ListarPagosPasajero?.sql).toContain('ORDER BY p.fecha_pago DESC, p.id DESC');
    expect(catalog.ContarPagosPasajero?.params).toEqual(['pasajeroUsuarioId']);
    expect(catalog.ActualizarPagoEstado?.params).toEqual(['paymentId', 'estado']);
    expect(catalog.ActualizarPagoEstado?.sql).toContain("estado_pago = 'PENDIENTE'");
    expect(catalog.ActualizarPagoEstado?.sql).toContain('updated_at = now()');
    for (const nombre of ['InsertarPago', 'ActualizarPagoEstado']) {
      expect(catalog[nombre]?.sql.toUpperCase(), nombre).not.toContain('DELETE');
    }
  });

  it('AC-014: las 6 consultas de calificación filtran por propietario, bloquean la caché y avanzan updated_at', () => {
    const catalog = loadQueryCatalog(TRIPS_QUERIES);
    expect(catalog.ObtenerViajeParaCalificacion?.params).toEqual(['viajeId', 'pasajeroUsuarioId']);
    expect(catalog.ObtenerViajeParaCalificacion?.sql).toContain('v.id = $1::uuid');
    expect(catalog.ObtenerViajeParaCalificacion?.sql).toContain('v.pasajero_usuario_id = $2::uuid');
    expect(catalog.ActualizarCalificacionViaje?.params).toEqual([
      'viajeId',
      'nota',
      'pasajeroUsuarioId',
      'conductorId',
    ]);
    expect(catalog.ActualizarCalificacionViaje?.sql).toContain('calificacion_viaje IS NULL');
    expect(catalog.ActualizarCalificacionViaje?.sql).toContain("estado = 'COMPLETADO'");
    expect(catalog.ActualizarCalificacionViaje?.sql).toContain('RETURNING');
    expect(catalog.BloquearConductor?.params).toEqual(['conductorId']);
    expect(catalog.BloquearConductor?.sql).toContain('FOR UPDATE');
    expect(catalog.ActualizarConductorCalificacion?.params).toEqual([
      'conductorId',
      'suma',
      'total',
      'promedio',
    ]);
    expect(catalog.ActualizarConductorCalificacion?.sql).toContain('$4::numeric');
    expect(catalog.ListarCalificacionesPasajero?.params).toEqual([
      'pasajeroUsuarioId',
      'limite',
      'desplazamiento',
    ]);
    expect(catalog.ListarCalificacionesPasajero?.sql).toContain('calificacion_viaje IS NOT NULL');
    expect(catalog.ListarCalificacionesPasajero?.sql).toContain('JOIN conductor c');
    expect(catalog.ListarCalificacionesPasajero?.sql).toContain('c.calificacion_promedio');
    expect(catalog.ListarCalificacionesPasajero?.sql).toContain(
      'ORDER BY v.updated_at DESC, v.id DESC',
    );
    expect(catalog.ContarCalificacionesPasajero?.params).toEqual(['pasajeroUsuarioId']);
    for (const nombre of ['ActualizarCalificacionViaje', 'ActualizarConductorCalificacion']) {
      expect(catalog[nombre]?.sql.toUpperCase(), nombre).not.toContain('DELETE');
      expect(catalog[nombre]?.sql, nombre).toContain('updated_at = now()');
    }
    for (const nombre of [
      'ObtenerViajeParaCalificacion',
      'ActualizarCalificacionViaje',
      'BloquearConductor',
      'ActualizarConductorCalificacion',
      'ListarCalificacionesPasajero',
      'ContarCalificacionesPasajero',
    ]) {
      expect(catalog[nombre]?.sql.toUpperCase(), nombre).not.toContain('FROM PERSONA');
      expect(catalog[nombre]?.sql.toUpperCase(), nombre).not.toContain('FROM USUARIO');
    }
  });
});

const FLEET_QUERIES = fileURLToPath(new URL('../../src/bo/Fleet/queries.yaml', import.meta.url));

describe('bo/Fleet/queries.yaml', () => {
  it('FR-002: es válido y contiene exactamente las 13 consultas de flota', () => {
    const catalog = fleetLoadQueryCatalog(FLEET_QUERIES);
    expect(Object.keys(catalog)).toEqual(
      expect.arrayContaining([
        'ListarConductores',
        'ContarConductores',
        'ObtenerConductorPorId',
        'ExisteConductorParaPersona',
        'InsertarConductor',
        'ActualizarConductor',
        'ActualizarConductorActivo',
        'ObtenerVehiculoPorId',
        'ExisteVehiculoParaConductor',
        'ExisteOtraPlaca',
        'InsertarVehiculo',
        'ActualizarVehiculo',
        'ActualizarVehiculoActivo',
      ]),
    );
    expect(Object.keys(catalog)).toHaveLength(13);
  });

  it('FR-002: el listado usa LEFT JOIN vehiculo y filtros opcionales por cast', () => {
    const catalog = fleetLoadQueryCatalog(FLEET_QUERIES);
    const listar = catalog.ListarConductores;
    expect(listar?.sql).toContain('LEFT JOIN vehiculo');
    expect(listar?.sql).toContain('$1::boolean IS NULL');
    expect(listar?.sql).toContain('$3::tipo_vehiculo_enum IS NULL');
    expect(listar?.params).toEqual([
      'activo',
      'disponible',
      'tipoVehiculo',
      'limite',
      'desplazamiento',
    ]);
  });
});
