import { describe, expect, it } from 'vitest';
import { createPasswordService } from '../../src/services/PasswordService.js';

// Parámetros de bajo costo: la suite no necesita el coste de producción.
const service = createPasswordService({ memoryCost: 1024, timeCost: 1, parallelism: 1 });

describe('services/PasswordService', () => {
  it('AC-005: el hash es argon2id, no la contraseña en claro, y es verificable', async () => {
    const hash = await service.hash('Secreta123');
    expect(hash).not.toContain('Secreta123');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await service.verify(hash, 'Secreta123')).toBe(true);
  });

  it('AC-007: verify es falso con una contraseña incorrecta', async () => {
    const hash = await service.hash('Secreta123');
    expect(await service.verify(hash, 'otra-clave')).toBe(false);
  });

  it('FR-009: verifyDummy no lanza ni revela el resultado', async () => {
    await expect(service.verifyDummy('cualquiera')).resolves.toBeUndefined();
  });
});
