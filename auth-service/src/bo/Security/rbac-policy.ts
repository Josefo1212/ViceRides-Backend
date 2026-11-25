/**
 * Política del RBAC administrativo (spec 006, `data-model.md` §3).
 *
 * Vive en **código** y no en el esquema, siguiendo el backend de referencia
 * (`Payroll-Backend`, `src/bo/Security/{Admin,User}.js`): son conjuntos de
 * tamaño fijo que un humano revisa al editarlos. No importa nada de `db/`,
 * `grpc/`, `routes/` ni `middlewares/` (Art. 5.2).
 */

/** Perfil que no se renombra ni se desactiva (409). */
export const PERFIL_PROTEGIDO = 'Superusuario';

/** Perfiles que solo un `Superusuario` puede asignar o revocar (403). */
export const PERFILES_PRIVILEGIADOS: ReadonlySet<string> = new Set([
  'Superusuario',
  'OperadorFlota',
  'Soporte',
  'Auditor',
]);

/** Perfiles que el propio usuario activa/desactiva sin aprobación (FR-011/012). */
export const AUTO_ASIGNABLES: ReadonlySet<string> = new Set(['Pasajero', 'ClienteDelivery']);

/** Acciones que no se pueden revocar a `Superusuario` (409). */
export const METODOS_CRITICOS: ReadonlySet<string> = new Set([
  'LIST_SUBSYSTEMS',
  'LIST_ACTIONS',
  'LIST_PROFILES',
  'CREATE_PROFILE',
  'EDIT_PROFILE',
  'SET_PROFILE_ACTIVE',
  'LIST_PERMISSIONS',
  'GRANT_PERMISSION',
  'REVOKE_PERMISSION',
  'SET_USER_PROFILES',
  'LIST_USER_PROFILES',
  'GET_MY_PROFILE',
]);

/**
 * Permisos base de todo perfil (incluidos los nuevos, FR-005): ver el propio
 * perfil, ver su menú (spec 009) y activar/desactivar los perfiles
 * auto-asignables (HU-005).
 */
export const PERMISOS_BASE: readonly string[] = [
  'GET_MY_PROFILE',
  'GET_MY_MENU',
  'ACTIVATE_MY_PROFILE',
  'DEACTIVATE_MY_PROFILE',
];

/** Forma válida de `nombre_perfil`. */
export const NOMBRE_PERFIL = /^[A-Za-z][A-Za-z0-9]{2,49}$/;

/** `true` si el perfil es privilegiado (solo un `Superusuario` lo asigna). */
export const esPrivilegiado = (nombre: string): boolean => PERFILES_PRIVILEGIADOS.has(nombre);

/** `true` si el usuario puede activar/desactivar el perfil por sí mismo. */
export const esAutoAsignable = (nombre: string): boolean => AUTO_ASIGNABLES.has(nombre);

/** `true` si la acción no se puede revocar a `Superusuario`. */
export const esMetodoCritico = (action: string): boolean => METODOS_CRITICOS.has(action);

/** `true` si el perfil no se renombra ni se desactiva. */
export const esPerfilProtegido = (nombre: string): boolean => nombre === PERFIL_PROTEGIDO;
