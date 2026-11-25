import { randomUUID } from 'node:crypto';
import { argon2id, hash as argon2Hash, verify as argon2Verify } from 'argon2';

/** Parámetros de argon2id: memoria en KiB, iteraciones y paralelismo. */
export interface PasswordOptions {
  readonly memoryCost: number;
  readonly timeCost: number;
  readonly parallelism: number;
}

/** Hashing y verificación de contraseñas con argon2id (nunca en claro). */
export interface PasswordService {
  /** Deriva el hash argon2id de una contraseña en claro. */
  hash(password: string): Promise<string>;
  /** Compara una contraseña con su hash almacenado. */
  verify(hash: string, password: string): Promise<boolean>;
  /** Verificación señuelo: iguala el tiempo cuando el usuario no existe (FR-009). */
  verifyDummy(password: string): Promise<void>;
}

/**
 * Crea el servicio de contraseñas argon2id. El hash señuelo se computa **una
 * sola vez** al construir el servicio, para no filtrar por temporización si el
 * usuario no existe. Nunca registra la contraseña ni el hash (FR-015).
 */
export const createPasswordService = (options: PasswordOptions): PasswordService => {
  const hashOptions = {
    type: argon2id,
    memoryCost: options.memoryCost,
    timeCost: options.timeCost,
    parallelism: options.parallelism,
  } as const;

  const dummyHash = argon2Hash(randomUUID(), hashOptions);

  return {
    hash: (password) => argon2Hash(password, hashOptions),
    verify: (hash, password) => argon2Verify(hash, password),
    verifyDummy: async (password) => {
      await argon2Verify(await dummyHash, password);
    },
  };
};
