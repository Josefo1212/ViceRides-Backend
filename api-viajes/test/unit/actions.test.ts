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

describe('dtos/actions — zona (011)', () => {
  it('FR-009: el registro cubre las 4 actions de zona', () => {
    expect(Object.keys(actionSchemas)).toEqual(
      expect.arrayContaining(['LIST_ZONES', 'CREATE_ZONE', 'EDIT_ZONE', 'SET_ZONE_ACTIVE']),
    );
  });

  it('AC-011: LIST_ZONES acepta {} y rechaza campos extra', () => {
    const schema = schemaFor('LIST_ZONES');
    expect(schema?.safeParse({}).success).toBe(true);
    expect(schema?.safeParse({ cityId: 3, isActive: true, page: 2, pageSize: 50 }).success).toBe(
      true,
    );
    expect(schema?.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('AC-011: LIST_ZONES rechaza pageSize por encima del máximo', () => {
    expect(schemaFor('LIST_ZONES')?.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(schemaFor('LIST_ZONES')?.safeParse({ pageSize: 0 }).success).toBe(false);
  });

  it('AC-011: CREATE_ZONE/EDIT_ZONE rechazan name vacío y cityId no entero', () => {
    expect(schemaFor('CREATE_ZONE')?.safeParse({ cityId: 3, name: 'Bella Vista' }).success).toBe(
      true,
    );
    expect(schemaFor('CREATE_ZONE')?.safeParse({ cityId: 3, name: '' }).success).toBe(false);
    expect(schemaFor('CREATE_ZONE')?.safeParse({ cityId: 1.5, name: 'X' }).success).toBe(false);
    expect(schemaFor('EDIT_ZONE')?.safeParse({ zoneId: 7, name: '' }).success).toBe(false);
  });

  it('AC-011: SET_ZONE_ACTIVE exige zoneId entero e isActive booleano', () => {
    expect(schemaFor('SET_ZONE_ACTIVE')?.safeParse({ zoneId: 7, isActive: false }).success).toBe(
      true,
    );
    expect(schemaFor('SET_ZONE_ACTIVE')?.safeParse({ zoneId: 7, isActive: 'no' }).success).toBe(
      false,
    );
  });
});
