import { describe, expect, it } from 'vitest';
import {
  AUTO_ASIGNABLES,
  METODOS_CRITICOS,
  PERFIL_PROTEGIDO,
  PERFILES_PRIVILEGIADOS,
  PERMISOS_BASE,
  esAutoAsignable,
  esMetodoCritico,
  esPerfilProtegido,
  esPrivilegiado,
} from '../../src/bo/Security/rbac-policy.js';

/**
 * AC-016: la política del RBAC vive en código y contiene exactamente los
 * conjuntos esperados (`data-model.md` §3).
 */
describe('bo/Security/rbac-policy', () => {
  it('AC-016: PERFIL_PROTEGIDO es Superusuario', () => {
    expect(PERFIL_PROTEGIDO).toBe('Superusuario');
    expect(esPerfilProtegido('Superusuario')).toBe(true);
    expect(esPerfilProtegido('Pasajero')).toBe(false);
  });

  it('AC-016: PERFILES_PRIVILEGIADOS es exactamente el conjunto esperado', () => {
    expect([...PERFILES_PRIVILEGIADOS].sort()).toEqual(
      ['Auditor', 'OperadorFlota', 'Soporte', 'Superusuario'].sort(),
    );
    expect(esPrivilegiado('OperadorFlota')).toBe(true);
    expect(esPrivilegiado('Conductor')).toBe(false);
  });

  it('AC-016: AUTO_ASIGNABLES es exactamente Pasajero y ClienteDelivery', () => {
    expect([...AUTO_ASIGNABLES].sort()).toEqual(['ClienteDelivery', 'Pasajero']);
    expect(esAutoAsignable('ClienteDelivery')).toBe(true);
    expect(esAutoAsignable('Conductor')).toBe(false);
  });

  it('AC-016: METODOS_CRITICOS cubre las 11 acciones de administración y GET_MY_PROFILE', () => {
    expect([...METODOS_CRITICOS].sort()).toEqual(
      [
        'CREATE_PROFILE',
        'EDIT_PROFILE',
        'GET_MY_PROFILE',
        'GRANT_PERMISSION',
        'LIST_ACTIONS',
        'LIST_PERMISSIONS',
        'LIST_PROFILES',
        'LIST_SUBSYSTEMS',
        'LIST_USER_PROFILES',
        'REVOKE_PERMISSION',
        'SET_PROFILE_ACTIVE',
        'SET_USER_PROFILES',
      ].sort(),
    );
    expect(esMetodoCritico('GRANT_PERMISSION')).toBe(true);
    expect(esMetodoCritico('ACTIVATE_MY_PROFILE')).toBe(false);
  });

  it('AC-016: PERMISOS_BASE es la base de sesión (perfil + auto-asignación)', () => {
    expect([...PERMISOS_BASE].sort()).toEqual([
      'ACTIVATE_MY_PROFILE',
      'DEACTIVATE_MY_PROFILE',
      'GET_MY_MENU',
      'GET_MY_PROFILE',
    ]);
  });

  it('AC-008 (009): GET_MY_MENU es un permiso base', () => {
    expect(PERMISOS_BASE).toContain('GET_MY_MENU');
  });
});
