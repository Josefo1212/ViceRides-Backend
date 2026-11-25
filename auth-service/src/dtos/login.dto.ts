import { z } from 'zod';

/**
 * Entrada de la verificación de credenciales (login). La ruta `POST /login` la
 * expone la spec `003`; el BO de 002 la consume directamente.
 */
export const loginSchema = z.object({
  identifier: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1),
});

export type LoginInput = z.infer<typeof loginSchema>;
