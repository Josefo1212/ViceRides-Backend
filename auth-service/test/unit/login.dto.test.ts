import { describe, expect, it } from 'vitest';
import { loginSchema } from '../../src/dtos/login.dto.js';

describe('dtos/login', () => {
  it('T-005: normaliza el identificador y exige contraseña', () => {
    const parsed = loginSchema.parse({ identifier: ' Ana@Example.com ', password: 'x' });
    expect(parsed.identifier).toBe('ana@example.com');
    expect(loginSchema.safeParse({ identifier: '', password: 'x' }).success).toBe(false);
    expect(loginSchema.safeParse({ identifier: 'ana', password: '' }).success).toBe(false);
  });
});
