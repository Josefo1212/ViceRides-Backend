import { describe, expect, it } from 'vitest';
import { createRevokedTokensSet } from '../../src/security/RevokedTokensSet.js';

describe('security/RevokedTokensSet', () => {
  it('AC-012: registra y consulta un jti revocado', () => {
    const set = createRevokedTokensSet();
    set.add('jti-1', new Date(Date.now() + 60_000));
    expect(set.has('jti-1')).toBe(true);
    expect(set.has('jti-2')).toBe(false);
  });

  it('AC-012: poda los jti ya expirados', () => {
    const set = createRevokedTokensSet();
    set.add('viejo', new Date(Date.now() - 1_000));
    set.add('vivo', new Date(Date.now() + 60_000));
    set.prune();
    expect(set.has('viejo')).toBe(false);
    expect(set.has('vivo')).toBe(true);
    expect(set.size).toBe(1);
  });

  it('AC-012: poda al agregar para acotar la memoria', () => {
    const set = createRevokedTokensSet();
    set.add('viejo', new Date(Date.now() - 1_000));
    set.add('nuevo', new Date(Date.now() + 60_000));
    expect(set.has('viejo')).toBe(false);
    expect(set.size).toBe(1);
  });
});
