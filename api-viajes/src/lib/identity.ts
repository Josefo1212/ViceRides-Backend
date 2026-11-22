import { ErrorNegocio } from '../errors/ErrorNegocio.js';

/**
 * Puerto de identidad hacia `auth-service` (spec 012, Art. 1.2, 1.3).
 *
 * Vive en `lib/` (transversal, importable por cualquier capa) para que los BO
 * resuelvan `persona`/`usuario` sin importar `grpc/` (Art. 5.2). `app.ts`
 * (composition root) registra el adaptador que envuelve al `AuthClient`. Sin
 * puerto cableado es un error de cableado (`INTERNAL_ERROR`), no de negocio: los
 * BO reflejables solo se ejecutan tras `buildApp`.
 */

/** Identidad resuelta de una persona, ya en inglés (Art. 4.4). */
export interface PersonaContext {
  readonly personaId: string;
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
  readonly active: boolean;
  /** `persona.ciudad_id` (gRPC, 014): cercanía del auto-dispatch. */
  readonly ciudadId: number;
}

export interface IdentityPort {
  /** `GetUserContext(userId)`; `undefined` si el usuario no existe. */
  getUserContext(userId: string): Promise<(PersonaContext & { found: boolean }) | undefined>;
  /** `GetPersonasContext(personaIds)` en lote; solo las personas encontradas. */
  getPersonasContext(personaIds: string[]): Promise<PersonaContext[]>;
}

let port: IdentityPort | undefined;

/** Registra (o limpia) el adaptador. Proceso-global: lo cablea `app.ts`. */
export const setIdentityPort = (next: IdentityPort | undefined): void => {
  port = next;
};

/**
 * Devuelve el puerto cableado o lanza `INTERNAL_ERROR` si falta (error de
 * cableado; los BO reflejables solo corren tras `buildApp`).
 */
export const requireIdentity = (): IdentityPort => {
  if (port === undefined) {
    throw new ErrorNegocio('INTERNAL_ERROR', 'Puerto de identidad no cableado');
  }
  return port;
};
