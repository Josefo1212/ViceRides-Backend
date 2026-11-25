import { describe, expect, it } from 'vitest';
import { createRegisterSchema, registerSchema } from '../../src/dtos/registro.dto.js';

const valid = {
  idCard: 'V12345678',
  firstName: 'Ana',
  lastName: 'Pérez',
  email: 'Ana@Example.com',
  phone: '+584121234567',
  cityId: 3,
  username: 'AnaPerez',
  password: '12345678',
};

describe('dtos/registro', () => {
  it('AC-001/FR-003: acepta un cuerpo válido y normaliza email/username', () => {
    const parsed = registerSchema.parse(valid);
    expect(parsed.email).toBe('ana@example.com');
    expect(parsed.username).toBe('anaperez');
    expect(parsed.cityId).toBe(3);
  });

  it('AC-002: rechaza un cuerpo inválido', () => {
    expect(registerSchema.safeParse({ ...valid, email: 'no-es-email' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, password: 'corta' }).success).toBe(false);
    const { firstName: _firstName, ...sinNombre } = valid;
    expect(registerSchema.safeParse(sinNombre).success).toBe(false);
  });

  it('AC-002: acepta fecha opcional, coacciona cityId y valida el formato de fecha', () => {
    const parsed = registerSchema.parse({ ...valid, birthDate: '1995-04-12', cityId: '5' });
    expect(parsed.birthDate).toBe('1995-04-12');
    expect(parsed.cityId).toBe(5);
    expect(registerSchema.safeParse({ ...valid, birthDate: '12/04/1995' }).success).toBe(false);
  });

  it('T-005: la longitud mínima de contraseña es configurable', () => {
    const estricto = createRegisterSchema(12);
    expect(estricto.safeParse({ ...valid, password: '12345678901' }).success).toBe(false);
    expect(estricto.safeParse({ ...valid, password: '123456789012' }).success).toBe(true);
  });
});
