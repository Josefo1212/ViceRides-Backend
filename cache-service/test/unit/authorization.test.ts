import { describe, expect, it } from 'vitest';
import { CacheStore } from '../../src/cache/CacheStore.js';
import { resolveAndAuthorize, type ResolveInput } from '../../src/services/AuthorizationService.js';

const PERFIL_CON_PERMISO = 3;
const PERFIL_SIN_PERMISO = 9;

/** Almacén con un RBAC mínimo: `GET_MY_PROFILE` y solo el perfil 3 autorizado. */
const buildStore = (): CacheStore => {
  const store = new CacheStore();
  store.replace({
    actionMap: new Map([
      ['GET_MY_PROFILE', { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }],
    ]),
    permissionMethodMap: new Map([['Security_Perfil_miPerfil_3', true]]),
  });
  return store;
};

const baseInput = (overrides: Partial<ResolveInput> = {}): ResolveInput => ({
  jti: 'jti-1',
  userId: 'usuario-1',
  iat: Math.floor(Date.now() / 1000),
  perfilIds: [PERFIL_CON_PERMISO],
  action: 'GET_MY_PROFILE',
  ...overrides,
});

describe('services/AuthorizationService', () => {
  it('AC-003: action conocida y perfil con permiso → OK con la ubicación', () => {
    const result = resolveAndAuthorize(buildStore(), baseInput());
    expect(result).toEqual({
      allowed: true,
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
      reason: 'OK',
    });
  });

  it('AC-004: action desconocida → UNKNOWN_ACTION sin ubicación', () => {
    const result = resolveAndAuthorize(buildStore(), baseInput({ action: 'NO_EXISTE' }));
    expect(result).toEqual({
      allowed: false,
      subsistema: '',
      clase: '',
      metodo: '',
      reason: 'UNKNOWN_ACTION',
    });
  });

  it('AC-005: action conocida sin permiso → FORBIDDEN con la ubicación', () => {
    const result = resolveAndAuthorize(
      buildStore(),
      baseInput({ perfilIds: [PERFIL_SIN_PERMISO] }),
    );
    expect(result).toEqual({
      allowed: false,
      subsistema: 'Security',
      clase: 'Perfil',
      metodo: 'miPerfil',
      reason: 'FORBIDDEN',
    });
  });

  it('AC-003: basta con que un perfil tenga el permiso', () => {
    const result = resolveAndAuthorize(
      buildStore(),
      baseInput({ perfilIds: [PERFIL_SIN_PERMISO, PERFIL_CON_PERMISO] }),
    );
    expect(result.reason).toBe('OK');
  });

  it('AC-006: jti revocado → REVOKED', () => {
    const store = buildStore();
    store.revokeToken('jti-1', Date.now() + 60_000);
    expect(resolveAndAuthorize(store, baseInput()).reason).toBe('REVOKED');
  });

  it('AC-007: usuario revocado → REVOKED solo si iat < since', () => {
    const store = buildStore();
    const nowSeconds = Math.floor(Date.now() / 1000);
    store.revokeUser('usuario-1', (nowSeconds - 30) * 1000);

    expect(resolveAndAuthorize(store, baseInput({ iat: nowSeconds - 60 })).reason).toBe('REVOKED');
    expect(resolveAndAuthorize(store, baseInput({ iat: nowSeconds })).reason).toBe('OK');
  });

  it('AC-008: token emitido antes del arranque → REVOKED', () => {
    const store = buildStore();
    const nowSeconds = Math.floor(Date.now() / 1000);
    expect(resolveAndAuthorize(store, baseInput({ iat: nowSeconds - 3600 })).reason).toBe(
      'REVOKED',
    );
  });

  it('precedencia: REVOKED gana a UNKNOWN_ACTION', () => {
    const store = buildStore();
    store.revokeToken('jti-1', Date.now() + 60_000);
    const result = resolveAndAuthorize(store, baseInput({ jti: 'jti-1', action: 'NO_EXISTE' }));
    expect(result.reason).toBe('REVOKED');
  });

  it('precedencia: UNKNOWN_ACTION gana a FORBIDDEN', () => {
    const result = resolveAndAuthorize(
      buildStore(),
      baseInput({ action: 'NO_EXISTE', perfilIds: [PERFIL_SIN_PERMISO] }),
    );
    expect(result.reason).toBe('UNKNOWN_ACTION');
  });
});
