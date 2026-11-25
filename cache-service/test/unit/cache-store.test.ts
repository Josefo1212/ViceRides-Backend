import { describe, expect, it } from 'vitest';
import { CacheStore } from '../../src/cache/CacheStore.js';
import type { CacheSnapshot } from '../../src/cache/loader.js';

const snapshot = (action: string, key: string): CacheSnapshot => ({
  actionMap: new Map([[action, { subsistema: 'Security', clase: 'Perfil', metodo: 'miPerfil' }]]),
  permissionMethodMap: new Map([[key, true]]),
});

describe('cache/CacheStore', () => {
  it('AC-015: expone los cuatro mapas y la marca de arranque', () => {
    const store = new CacheStore();
    expect(store.actionMap.size).toBe(0);
    expect(store.permissionMethodMap.size).toBe(0);
    expect(store.revokedTokensSet.size).toBe(0);
    expect(store.revokedUsersMap.size).toBe(0);
    expect(store.startTime).toBeLessThanOrEqual(Date.now());
  });

  it('AC-004/FR-009: no está listo hasta la primera carga', () => {
    const store = new CacheStore();
    expect(store.isReady).toBe(false);
    expect(store.readyTime).toBe(0);

    store.replace(snapshot('GET_MY_PROFILE', 'Security_Perfil_miPerfil_3'));
    expect(store.isReady).toBe(true);
    expect(store.readyTime).toBeGreaterThan(0);
  });

  it('AC-007: replace sustituye la referencia de forma atómica', () => {
    const store = new CacheStore();
    const a = snapshot('A', 'k_a');
    const b = snapshot('B', 'k_b');
    store.replace(a);

    const antes = store.snapshot();
    expect(antes).toBe(a);
    expect(antes.actionMap.has('A')).toBe(true);

    store.replace(b);
    // La referencia antigua queda intacta y completa.
    expect(antes.actionMap.has('A')).toBe(true);
    expect(antes.permissionMethodMap.has('k_a')).toBe(true);

    // Toda lectura intercalada ve un snapshot completo (a o b), nunca mezclado.
    const vistos: CacheSnapshot[] = [];
    for (let i = 0; i < 100; i += 1) {
      if (i === 50) store.replace(a);
      const visto = store.snapshot();
      vistos.push(visto);
      expect(visto.actionMap.has('A') === visto.permissionMethodMap.has('k_a')).toBe(true);
      expect(visto.actionMap.has('B') === visto.permissionMethodMap.has('k_b')).toBe(true);
    }
    expect(vistos.every((v) => v === a || v === b)).toBe(true);
  });

  it('FR-015: revokeToken/isTokenRevoked con poda por expiración', () => {
    const store = new CacheStore();
    const futuro = Date.now() + 60_000;
    const pasado = Date.now() - 1_000;

    store.revokeToken('jti-1', futuro);
    expect(store.isTokenRevoked('jti-1')).toBe(true);
    expect(store.revokedTokensSet.get('jti-1')).toBe(futuro);

    store.revokeToken('jti-viejo', pasado);
    expect(store.isTokenRevoked('jti-viejo')).toBe(false);
    expect(store.revokedTokensSet.has('jti-viejo')).toBe(false);
    expect(store.isTokenRevoked('jti-desconocido')).toBe(false);
  });

  it('FR-015: revokeUser conserva el since mayor', () => {
    const store = new CacheStore();
    expect(store.userRevokedSince('u1')).toBeUndefined();

    store.revokeUser('u1', 1_000);
    expect(store.userRevokedSince('u1')).toBe(1_000);

    store.revokeUser('u1', 500);
    expect(store.userRevokedSince('u1')).toBe(1_000);

    store.revokeUser('u1', 2_000);
    expect(store.userRevokedSince('u1')).toBe(2_000);
  });
});
