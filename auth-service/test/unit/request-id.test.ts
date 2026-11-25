import { describe, expect, it } from 'vitest';
import { resolveRequestId } from '../../src/lib/requestId.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Control #8 del checklist de seguridad: el `x-request-id` entrante se acepta
 * solo si es seguro (alfabeto acotado, ≤ 64 caracteres); si no, se genera un
 * uuid (antiinyección de logs y `request_id` fuera de rango).
 */
describe('lib/requestId', () => {
  it('acepta un id válido sin cambios', () => {
    expect(resolveRequestId('abc-123_4.5:6')).toBe('abc-123_4.5:6');
    expect(resolveRequestId('a'.repeat(64))).toBe('a'.repeat(64));
  });

  it('genera un uuid cuando falta', () => {
    expect(resolveRequestId(undefined)).toMatch(UUID);
  });

  it('capa un id inválido a un uuid', () => {
    expect(resolveRequestId('')).toMatch(UUID);
    expect(resolveRequestId('a'.repeat(65))).toMatch(UUID);
    expect(resolveRequestId('con espacio')).toMatch(UUID);
    expect(resolveRequestId('inyeccion\nfalsa')).toMatch(UUID);
    expect(resolveRequestId('acentué')).toMatch(UUID);
  });
});
