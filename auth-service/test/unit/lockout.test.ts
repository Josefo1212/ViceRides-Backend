import { describe, expect, it } from 'vitest';
import {
  estaBloqueado,
  siguienteFallo,
  type LockoutPolicy,
} from '../../src/bo/Security/lockout.js';

const policy: LockoutPolicy = { maxIntentos: 3, minutosBloqueo: 15 };
const ahora = new Date('2026-01-01T00:00:00.000Z');

describe('bo/Security/lockout', () => {
  it('AC-008: incrementa el contador mientras no se alcanza el umbral', () => {
    expect(siguienteFallo({ intentosFallidos: 0, bloqueadoHasta: null }, policy, ahora)).toEqual({
      intentosFallidos: 1,
      bloqueadoHasta: null,
    });
  });

  it('AC-008: al alcanzar el umbral fija el bloqueo y reinicia el contador', () => {
    const resultado = siguienteFallo({ intentosFallidos: 2, bloqueadoHasta: null }, policy, ahora);
    expect(resultado.intentosFallidos).toBe(0);
    expect(resultado.bloqueadoHasta?.getTime()).toBe(ahora.getTime() + 15 * 60_000);
  });

  it('AC-008: distingue bloqueo vigente, expirado y ausente', () => {
    const futuro = new Date(ahora.getTime() + 60_000);
    const pasado = new Date(ahora.getTime() - 60_000);
    expect(estaBloqueado({ intentosFallidos: 0, bloqueadoHasta: futuro }, ahora)).toBe(true);
    expect(estaBloqueado({ intentosFallidos: 0, bloqueadoHasta: pasado }, ahora)).toBe(false);
    expect(estaBloqueado({ intentosFallidos: 0, bloqueadoHasta: null }, ahora)).toBe(false);
  });
});
