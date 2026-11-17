/**
 * Motor de reflexión de `auth-service`.
 *
 * Aquí vivirán `BoMap`, `ClaseCache` y `executeMethod` (spec
 * `004-security-engine`), más las cachés en RAM (`ActionMap`,
 * `PermissionMethodMap`, `RevokedTokensSet`). En 001 solo se fija el contrato
 * para no reestructurar el proyecto después (ADR-0002).
 */

/** Contexto del usuario que se pasa a los BO. Nunca el `request` de Fastify. */
export interface UserContext {
  usuarioId: string;
  email: string;
  perfiles: number[];
  requestId: string;
}
