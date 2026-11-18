import { describe, expect, it } from 'vitest';
import { actionSchemas, schemaFor } from '../../src/dtos/actions.js';

const ACCIONES_006 = [
  'LIST_SUBSYSTEMS',
  'LIST_ACTIONS',
  'LIST_PROFILES',
  'CREATE_PROFILE',
  'EDIT_PROFILE',
  'SET_PROFILE_ACTIVE',
  'LIST_PERMISSIONS',
  'GRANT_PERMISSION',
  'REVOKE_PERMISSION',
  'ACTIVATE_MY_PROFILE',
  'DEACTIVATE_MY_PROFILE',
  'SET_USER_PROFILES',
  'LIST_USER_PROFILES',
] as const;

const parse = (action: string, params: unknown): boolean =>
  schemaFor(action)?.safeParse(params).success ?? false;

const UUID = '3f1d6a2e-9c4b-4e8a-9f0d-1b2c3d4e5f60';

/**
 * AC-003: cada acción de 006 tiene esquema Zod; los `params` mal formados se
 * rechazan (Art. 3.3, 3.6).
 */
describe('dtos/rbac', () => {
  it('AC-003: registra las 13 acciones nuevas', () => {
    for (const action of ACCIONES_006) {
      expect(Object.keys(actionSchemas)).toContain(action);
      expect(schemaFor(action)).toBeDefined();
    }
  });

  it('AC-003: acepta params válidos', () => {
    expect(parse('LIST_SUBSYSTEMS', {})).toBe(true);
    expect(parse('LIST_ACTIONS', { subsystem: 'Security', className: 'Perfil' })).toBe(true);
    expect(parse('LIST_ACTIONS', {})).toBe(true);
    expect(parse('LIST_PROFILES', {})).toBe(true);
    expect(parse('CREATE_PROFILE', { name: 'Auditor', description: 'x' })).toBe(true);
    expect(parse('CREATE_PROFILE', { name: 'Nuevo', templateProfileId: 3 })).toBe(true);
    expect(parse('EDIT_PROFILE', { profileId: 1, name: 'Renombrado' })).toBe(true);
    expect(parse('SET_PROFILE_ACTIVE', { profileId: 1, active: false })).toBe(true);
    expect(parse('LIST_PERMISSIONS', { profileId: 1 })).toBe(true);
    expect(parse('GRANT_PERMISSION', { profileId: 1, action: 'GET_MY_PROFILE' })).toBe(true);
    expect(parse('REVOKE_PERMISSION', { profileId: 1, action: 'GRANT_PERMISSION' })).toBe(true);
    expect(parse('ACTIVATE_MY_PROFILE', { profileId: 1 })).toBe(true);
    expect(parse('DEACTIVATE_MY_PROFILE', { profileId: 1 })).toBe(true);
    expect(parse('SET_USER_PROFILES', { userId: UUID, profileIds: [1, 2] })).toBe(true);
    expect(parse('LIST_USER_PROFILES', { userId: UUID })).toBe(true);
  });

  it('AC-003: rechaza nombres y actions mal formados', () => {
    expect(parse('CREATE_PROFILE', { name: 'ab' })).toBe(false);
    expect(parse('CREATE_PROFILE', { name: '1Invalido' })).toBe(false);
    expect(parse('CREATE_PROFILE', { name: 'con-espacio' })).toBe(false);
    expect(parse('GRANT_PERMISSION', { profileId: 1, action: 'minusculas' })).toBe(false);
    expect(parse('GRANT_PERMISSION', { profileId: 1, action: 'CON ESPACIO' })).toBe(false);
  });

  it('AC-003: rechaza ids y userId mal formados', () => {
    expect(parse('LIST_PERMISSIONS', { profileId: 0 })).toBe(false);
    expect(parse('LIST_PERMISSIONS', { profileId: -3 })).toBe(false);
    expect(parse('LIST_PERMISSIONS', { profileId: 'no-numero' })).toBe(false);
    expect(parse('LIST_USER_PROFILES', { userId: 'no-uuid' })).toBe(false);
  });

  it('AC-003: rechaza campos extra (strictObject)', () => {
    expect(parse('LIST_PROFILES', { extra: 1 })).toBe(false);
    expect(parse('LIST_SUBSYSTEMS', { inesperado: true })).toBe(false);
    expect(parse('ACTIVATE_MY_PROFILE', { profileId: 1, extra: 1 })).toBe(false);
  });

  it('AC-003: SET_USER_PROFILES exige arreglo no vacío y sin duplicados', () => {
    expect(parse('SET_USER_PROFILES', { userId: UUID, profileIds: [] })).toBe(false);
    expect(parse('SET_USER_PROFILES', { userId: UUID, profileIds: [1, 1] })).toBe(false);
    expect(parse('SET_USER_PROFILES', { userId: UUID, profileIds: [1, 0] })).toBe(false);
  });
});
