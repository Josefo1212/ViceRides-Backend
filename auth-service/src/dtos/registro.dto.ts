import { z } from 'zod';

/**
 * Contrato HTTP de `POST /register` (inglés `camelCase`, Art. 4.4).
 * `email` y `username` se normalizan (recorte + minúsculas) antes de validar
 * la unicidad y de escribir (FR-003). La longitud mínima de la contraseña es
 * configurable (FR-002).
 */
export const createRegisterSchema = (minPasswordLength: number) =>
  z.object({
    idCard: z.string().trim().min(1).max(20),
    firstName: z.string().trim().min(1).max(80),
    lastName: z.string().trim().min(1).max(80),
    email: z.string().trim().toLowerCase().pipe(z.email().max(120)),
    phone: z.string().trim().min(1).max(20),
    birthDate: z.iso.date().optional(),
    cityId: z.coerce.number().int().positive(),
    username: z.string().trim().toLowerCase().min(1).max(60),
    password: z.string().min(minPasswordLength),
  });

/** Esquema con la política por defecto (mínimo 8 caracteres). */
export const registerSchema = createRegisterSchema(8);

export type RegisterInput = z.infer<ReturnType<typeof createRegisterSchema>>;
