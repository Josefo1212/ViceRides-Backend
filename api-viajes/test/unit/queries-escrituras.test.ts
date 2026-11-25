import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadQueryCatalog } from '../../src/bo/Trips/loader.js';
import { loadQueryCatalog as loadFleetCatalog } from '../../src/bo/Fleet/loader.js';

const QUERIES = fileURLToPath(new URL('../../src/bo/Trips/queries.yaml', import.meta.url));
const FLEET_QUERIES = fileURLToPath(new URL('../../src/bo/Fleet/queries.yaml', import.meta.url));

/** Tablas ajenas a `api-viajes`: identidad, RBAC y geografía (Art. 1.3). */
const TABLAS_AJENAS = [
  'ciudad',
  'entidad_federal',
  'persona',
  'usuario',
  'perfil',
  'usuario_perfil',
  'subsistema',
  'clase',
  'metodo',
  'permiso_metodo',
  'sesion',
  'auditoria',
  'menu',
  'opcion',
  'permiso_opcion',
];

/** Tablas destino de `INSERT`/`UPDATE`/`DELETE` en un SQL. */
const tablasEscritas = (sql: string): string[] => {
  const destinos: string[] = [];
  for (const match of sql.matchAll(/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([a-z_]+)/gi)) {
    destinos.push(match[1]!.toLowerCase());
  }
  return destinos;
};

/**
 * FR-016/AC-017/AC-015 (Art. 1.3): `api-viajes` solo escribe sus tablas
 * (`zona`, `viaje`, `pago_viaje` y, desde `016`, la caché de `conductor`).
 * `ciudad`/`entidad_federal` y las de identidad/RBAC nunca se escriben; la
 * cancelación es un `UPDATE`, jamás un `DELETE` (Art. 2.4).
 */
describe('bo/Trips/queries.yaml — escrituras', () => {
  const catalog = loadQueryCatalog(QUERIES);
  const PROPIAS = ['zona', 'viaje', 'pago_viaje', 'conductor'];

  it('solo escribe tablas propias del servicio', () => {
    for (const [name, definition] of Object.entries(catalog)) {
      for (const destino of tablasEscritas(definition.sql)) {
        expect(PROPIAS, `${name} escribe en "${destino}"`).toContain(destino);
      }
    }
  });

  it('FR-002/AC-011: el alta y la cancelación de viaje son INSERT/UPDATE sobre `viaje`', () => {
    expect(tablasEscritas(catalog.InsertarViaje?.sql ?? '')).toEqual(['viaje']);
    expect(tablasEscritas(catalog.ActualizarViajeCancelado?.sql ?? '')).toEqual(['viaje']);
    for (const definition of Object.values(catalog)) {
      expect(definition.sql).not.toMatch(/\bDELETE\b/i);
    }
  });

  it('ninguna sentencia escribe en tablas ajenas (identidad/RBAC/geografía)', () => {
    for (const [name, definition] of Object.entries(catalog)) {
      const destinos = tablasEscritas(definition.sql);
      for (const ajena of TABLAS_AJENAS) {
        expect(destinos, `${name} no debe escribir en "${ajena}"`).not.toContain(ajena);
      }
    }
  });

  it('AC-018: las escrituras del ciclo son UPDATE de `viaje`, jamás DELETE', () => {
    const escriturasCiclo = [
      'AsignarConductorViaje',
      'IniciarViaje',
      'FinalizarViaje',
      'ActualizarViajeCanceladoPor',
    ];
    for (const name of escriturasCiclo) {
      expect(tablasEscritas(catalog[name]?.sql ?? ''), name).toEqual(['viaje']);
    }
    for (const definition of Object.values(catalog)) {
      expect(definition.sql).not.toMatch(/\bDELETE\b/i);
      expect(definition.sql).not.toMatch(/\bUPDATE\s+vehiculo\b/i);
      expect(definition.sql).not.toMatch(/SET\s+disponible\b/i);
    }
  });

  it('AC-015: solo la caché de calificaciones escribe `conductor`, con updated_at', () => {
    const queEscribenConductor = Object.entries(catalog)
      .filter(([, definition]) => tablasEscritas(definition.sql).includes('conductor'))
      .map(([name]) => name);
    expect(queEscribenConductor).toEqual(['ActualizarConductorCalificacion']);
    expect(catalog.ActualizarConductorCalificacion?.sql).toContain('updated_at = now()');
    expect(catalog.ActualizarConductorCalificacion?.sql.toUpperCase()).not.toContain('DELETE');
  });

  it('AC-020: las escrituras de pago son INSERT/UPDATE de pago_viaje, jamás DELETE', () => {
    expect(tablasEscritas(catalog.InsertarPago?.sql ?? '')).toEqual(['pago_viaje']);
    expect(tablasEscritas(catalog.ActualizarPagoEstado?.sql ?? '')).toEqual(['pago_viaje']);
  });

  it('AC-013: la relectura por clave prioriza la fila viva sobre un RECHAZADO histórico', () => {
    const sql = catalog.ObtenerPagoPorIdempotencia?.sql ?? '';
    expect(sql).toMatch(/ORDER BY \(p\.estado_pago = 'RECHAZADO'\) ASC/i);
    expect(sql).toMatch(/LIMIT 1/i);
  });

  it('AC-018: el catálogo de Trips no lee identidad ni tablas de RBAC', () => {
    const PROHIBIDAS = [
      'persona',
      'usuario',
      'perfil',
      'usuario_perfil',
      'subsistema',
      'clase',
      'metodo',
      'permiso_metodo',
    ];
    for (const [name, definition] of Object.entries(catalog)) {
      const origenes = tablasLeidas(definition.sql);
      for (const prohibida of PROHIBIDAS) {
        expect(origenes, `${name} no debe leer "${prohibida}"`).not.toContain(prohibida);
      }
    }
  });
});

/** Tablas que una sentencia lee (`FROM`/`JOIN`). */
const tablasLeidas = (sql: string): string[] => {
  const origenes: string[] = [];
  for (const match of sql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi)) {
    origenes.push(match[1]!.toLowerCase());
  }
  return origenes;
};

/**
 * FR-022/AC-021 (Art. 1.2, 1.3): el catálogo de `Fleet` solo escribe sus tablas
 * (`conductor`/`vehiculo`) y **nunca** lee `persona`/`usuario`: la identidad llega
 * por gRPC. `vehiculo` se lee por el `LEFT JOIN` del listado, pero sigue siendo
 * tabla propia.
 */
describe('bo/Fleet/queries.yaml — fronteras de escritura y lectura', () => {
  const catalog = loadFleetCatalog(FLEET_QUERIES);
  const PROPIAS = ['conductor', 'vehiculo'];
  const IDENTIDAD = ['persona', 'usuario'];

  it('solo escribe `conductor`/`vehiculo`', () => {
    for (const [name, definition] of Object.entries(catalog)) {
      for (const destino of tablasEscritas(definition.sql)) {
        expect(PROPIAS, `${name} escribe en "${destino}"`).toContain(destino);
      }
    }
  });

  it('ninguna sentencia escribe en tablas ajenas (identidad/RBAC/geografía)', () => {
    for (const [name, definition] of Object.entries(catalog)) {
      const destinos = tablasEscritas(definition.sql);
      for (const ajena of TABLAS_AJENAS) {
        expect(destinos, `${name} no debe escribir en "${ajena}"`).not.toContain(ajena);
      }
    }
  });

  it('ninguna sentencia lee `persona`/`usuario` (la identidad llega por gRPC)', () => {
    for (const [name, definition] of Object.entries(catalog)) {
      const origenes = tablasLeidas(definition.sql);
      for (const identidad of IDENTIDAD) {
        expect(origenes, `${name} no debe leer "${identidad}"`).not.toContain(identidad);
      }
    }
  });
});
