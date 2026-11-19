import { describe, expect, it } from 'vitest';
import { actionSchemas, schemaFor, type ActionName } from '../../src/dtos/actions.js';

describe('dtos/actions', () => {
  it('AC-010: el registro cubre GET_MY_CONTEXT', () => {
    expect(Object.keys(actionSchemas)).toContain('GET_MY_CONTEXT');
    expect(schemaFor('GET_MY_CONTEXT')).toBeDefined();
  });

  it('AC-010: una action sin esquema devuelve undefined', () => {
    expect(schemaFor('NO_EXISTE')).toBeUndefined();
  });

  it('AC-010: GET_MY_CONTEXT acepta params vacíos y rechaza campos extra', () => {
    const schema = schemaFor('GET_MY_CONTEXT');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('AC-010: ActionName deriva de las claves del registro', () => {
    const nombre: ActionName = 'GET_MY_CONTEXT';
    expect(actionSchemas[nombre]).toBeDefined();
  });
});
