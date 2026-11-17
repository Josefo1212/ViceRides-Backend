/**
 * Motor de reflexión de `auth-service`.
 *
 * Aquí viven `BoMap`, `ClaseCache` y `executeMethod` (spec
 * `004-security-engine`), más las cachés en RAM (`ActionMap`,
 * `PermissionMethodMap`). El `RevokedTokensSet` vive en su propio módulo.
 */

export type { UserContext } from '../lib/context.js';
