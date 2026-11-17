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
});
