import { describe, expect, it } from 'vitest';
import { actionSchemas, schemaFor } from '../../src/dtos/actions.js';

describe('dtos/actions', () => {
  it('AC-010: el registro cubre la action GET_MY_PROFILE', () => {
    expect(Object.keys(actionSchemas)).toContain('GET_MY_PROFILE');
  });

  it('AC-011: schemaFor devuelve undefined para una action sin esquema', () => {
    expect(schemaFor('GET_MY_PROFILE')).toBeDefined();
    expect(schemaFor('NO_EXISTE')).toBeUndefined();
  });

  it('AC-009: el esquema de GET_MY_PROFILE es estricto', () => {
    const schema = schemaFor('GET_MY_PROFILE');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('AC-001 (009): el registro cubre GET_MY_MENU con profileId opcional', () => {
    const schema = schemaFor('GET_MY_MENU');
    expect(schema).toBeDefined();
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({ profileId: 2 }).success).toBe(true);
    expect(schema?.safeParse({ profileId: '3' }).success).toBe(true);
  });

  it('AC-004 (009): rechaza profileId no entero positivo y campos extra', () => {
    const schema = schemaFor('GET_MY_MENU');
    expect(schema?.safeParse({ profileId: 0 }).success).toBe(false);
    expect(schema?.safeParse({ profileId: -1 }).success).toBe(false);
    expect(schema?.safeParse({ profileId: 1.5 }).success).toBe(false);
    expect(schema?.safeParse({ profileId: 'abc' }).success).toBe(false);
    expect(schema?.safeParse({ extra: 1 }).success).toBe(false);
  });
});
