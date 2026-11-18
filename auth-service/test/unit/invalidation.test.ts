import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  notifyInvalidation,
  setInvalidationPort,
  type InvalidationPort,
} from '../../src/lib/invalidation.js';

/**
 * AC-019/AC-020/AC-021 (unidad): el puerto es un no-op sin adaptador, traduce
 * cada tipo de invalidación y nunca propaga un fallo (best-effort).
 */
describe('lib/invalidation', () => {
  afterEach(() => setInvalidationPort(undefined));

  it('sin puerto es un no-op', async () => {
    await expect(notifyInvalidation({ kind: 'permissions' })).resolves.toBeUndefined();
    await expect(notifyInvalidation({ kind: 'user-tokens', userId: 'x' })).resolves.toBeUndefined();
  });

  it('permissions llama a reloadPermissions', async () => {
    const port: InvalidationPort = {
      reloadPermissions: vi.fn().mockResolvedValue(undefined),
      revokeUserTokens: vi.fn().mockResolvedValue(undefined),
    };
    setInvalidationPort(port);

    await notifyInvalidation({ kind: 'permissions' });

    expect(port.reloadPermissions).toHaveBeenCalledOnce();
    expect(port.revokeUserTokens).not.toHaveBeenCalled();
  });

  it('user-tokens llama a revokeUserTokens con el userId', async () => {
    const port: InvalidationPort = {
      reloadPermissions: vi.fn().mockResolvedValue(undefined),
      revokeUserTokens: vi.fn().mockResolvedValue(undefined),
    };
    setInvalidationPort(port);

    await notifyInvalidation({ kind: 'user-tokens', userId: 'user-1' });

    expect(port.revokeUserTokens).toHaveBeenCalledWith('user-1');
    expect(port.reloadPermissions).not.toHaveBeenCalled();
  });

  it('un fallo del puerto no propaga (best-effort)', async () => {
    setInvalidationPort({
      reloadPermissions: vi.fn().mockRejectedValue(new Error('cache caído')),
      revokeUserTokens: vi.fn().mockRejectedValue(new Error('cache caído')),
    });

    await expect(notifyInvalidation({ kind: 'permissions' })).resolves.toBeUndefined();
    await expect(notifyInvalidation({ kind: 'user-tokens', userId: 'u' })).resolves.toBeUndefined();
  });
});
