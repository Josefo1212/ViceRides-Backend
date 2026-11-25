import { describe, expect, it } from 'vitest';
import { actionSchemas, schemaFor, type ActionName } from '../../src/dtos/actions.js';

describe('registro de actions (T-011 / FR-010 / AC-009)', () => {
  it('contiene exactamente GET_DELIVERY_CONTEXT con esquema estricto vacío', () => {
    expect(Object.keys(actionSchemas)).toEqual(['GET_DELIVERY_CONTEXT']);
    expect(schemaFor('GET_DELIVERY_CONTEXT')).toBeDefined();
  });

  it('una action sin esquema devuelve undefined (no se ejecuta)', () => {
    expect(schemaFor('NO_EXISTE')).toBeUndefined();
    expect(schemaFor('GET_MY_CONTEXT')).toBeUndefined();
  });

  it('acepta params vacíos y rechaza cualquier campo extra', () => {
    const schema = schemaFor('GET_DELIVERY_CONTEXT');
    expect(schema?.safeParse({}).success).toBe(true);
    for (const params of [
      { extra: 1 },
      { userId: 'inyectado' },
      { perfiles: [1] },
      { requestId: 'inyectado' },
      { email: 'user@example.com' },
    ]) {
      expect(schema?.safeParse(params).success, JSON.stringify(params)).toBe(false);
    }
  });

  it('ActionName deriva de las claves del registro', () => {
    const nombre: ActionName = 'GET_DELIVERY_CONTEXT';
    expect(actionSchemas[nombre]).toBeDefined();
  });
});
