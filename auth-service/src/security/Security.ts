import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { QueryResultRow } from 'pg';
import type { QueryCatalog } from '../bo/Security/loader.js';
import type { Database } from '../database/Database.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import type { AccessClaims, UserContext } from '../lib/context.js';

export type { UserContext } from '../lib/context.js';

/**
 * Motor de reflexión de `auth-service` (Art. 4.5).
 *
 * `refreshBo()` registra las clases `<Subsistema>/<Clase>` de `src/bo/`;
 * `loadCaches()` carga de la BD el `ActionMap` y el `PermissionMethodMap`;
 * `executeMethod()` instancia `new Clase(db, userContext)` y ejecuta el método.
 * El estado (`BoMap`, `ClaseCache`, `ActionMap`, `PermissionMethodMap`) vive en
 * RAM de una sola réplica (Art. 1.4).
 */

/** Acción resuelta del `ActionMap`: nunca proviene de la entrada del cliente. */
export interface ActionDescriptor {
  readonly action: string;
  readonly subsistema: string;
  readonly clase: string;
  readonly metodo: string;
}

/** Nombres de subsistema/clase/método (Art. 3.3). */
const NAME_PATTERN = /^[A-Za-z0-9]+$/;
/** Archivo de clase en PascalCase (`Perfil.ts`); excluye `loader.ts` y auxiliares. */
const CLASE_FILE_PATTERN = /^([A-Z][A-Za-z0-9]*)\.(?:ts|js)$/;

/** Llave de permiso `Subsistema_Clase_metodo_perfilId` (Art. 3.3). */
export const permissionKey = (
  subsistema: string,
  clase: string,
  metodo: string,
  perfilId: number,
): string => `${subsistema}_${clase}_${metodo}_${perfilId}`;

/** Dependencias del motor (inyectadas por el cableado). */
export interface SecurityDeps {
  readonly db: Database;
  readonly queries: QueryCatalog;
  /** Raíz de los BO; por defecto `../bo` respecto a este módulo (`src/` o `dist/`). */
  readonly boRoot?: string;
}

export interface Security {
  /** Escanea `bo/` y registra `<Subsistema>_<Clase>` → ruta en `BoMap` (FR-001). */
  refreshBo(): void;
  /** Carga `ActionMap` y `PermissionMethodMap` desde la BD (FR-003, FR-004). */
  loadCaches(): Promise<void>;
  /** `action` → descriptor, o `undefined` si no existe o está inactiva (FR-006). */
  resolveAction(action: string): ActionDescriptor | undefined;
  /** Deny by default: algún perfil del usuario tiene la llave de permiso (FR-006). */
  isAllowed(descriptor: ActionDescriptor, perfiles: readonly number[]): boolean;
  /** Instancia el BO y ejecuta el método por reflexión (FR-002). */
  executeMethod(
    descriptor: ActionDescriptor,
    params: unknown,
    userContext: UserContext,
  ): Promise<unknown>;
  readonly boMap: ReadonlyMap<string, string>;
  readonly actionMap: ReadonlyMap<string, ActionDescriptor>;
  readonly permissionMethodMap: ReadonlyMap<string, true>;
  readonly claseCache: ReadonlyMap<string, unknown>;
}

interface ActionRow extends QueryResultRow {
  action: string;
  subsistema: string;
  clase: string;
  metodo: string;
}

interface PermissionRow extends QueryResultRow {
  subsistema: string;
  clase: string;
  metodo: string;
  perfil_id: number;
}

/** BO instanciable por el motor: constructor `(db, userContext)` (Art. 4.5). */
type BoConstructor = new (db: Database, userContext: UserContext) => Record<string, unknown>;

/** Fallo interno del motor: 500 sin detalle (Art. 4.5). */
const internal = (message: string): ErrorNegocio =>
  new ErrorNegocio('INTERNAL_ERROR', message, { expose: false });

export const createSecurity = (deps: SecurityDeps): Security => {
  const boRoot = deps.boRoot ?? fileURLToPath(new URL('../bo', import.meta.url));
  const boMap = new Map<string, string>();
  const claseCache = new Map<string, unknown>();
  const actionMap = new Map<string, ActionDescriptor>();
  const permissionMethodMap = new Map<string, true>();

  const refreshBo = (): void => {
    boMap.clear();
    claseCache.clear();
    for (const entry of readdirSync(boRoot, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const match = CLASE_FILE_PATTERN.exec(entry.name);
      if (match === null) continue;
      const segmentos = relative(boRoot, entry.parentPath).split(sep);
      const subsistema = segmentos.length === 1 ? segmentos[0] : undefined;
      if (subsistema === undefined || !NAME_PATTERN.test(subsistema)) continue;
      boMap.set(`${subsistema}_${match[1]!}`, join(entry.parentPath, entry.name));
    }
  };

  const loadCaches = async (): Promise<void> => {
    const actionQuery = deps.queries.CargarActionMap;
    const permissionQuery = deps.queries.CargarPermissionMethodMap;
    if (actionQuery === undefined || permissionQuery === undefined) {
      throw internal('Catálogo de queries incompleto para el motor de seguridad');
    }

    actionMap.clear();
    const acciones = await deps.db.query<ActionRow>(actionQuery.sql);
    for (const row of acciones.rows) {
      actionMap.set(row.action, {
        action: row.action,
        subsistema: row.subsistema,
        clase: row.clase,
        metodo: row.metodo,
      });
    }

    permissionMethodMap.clear();
    const permisos = await deps.db.query<PermissionRow>(permissionQuery.sql);
    for (const row of permisos.rows) {
      permissionMethodMap.set(
        permissionKey(row.subsistema, row.clase, row.metodo, row.perfil_id),
        true,
      );
    }
  };

  const resolveAction = (action: string): ActionDescriptor | undefined => actionMap.get(action);

  const isAllowed = (descriptor: ActionDescriptor, perfiles: readonly number[]): boolean =>
    perfiles.some((perfilId) =>
      permissionMethodMap.has(
        permissionKey(descriptor.subsistema, descriptor.clase, descriptor.metodo, perfilId),
      ),
    );

  const executeMethod = async (
    descriptor: ActionDescriptor,
    params: unknown,
    userContext: UserContext,
  ): Promise<unknown> => {
    const { subsistema, clase, metodo } = descriptor;
    for (const nombre of [subsistema, clase, metodo]) {
      if (!NAME_PATTERN.test(nombre)) {
        throw internal('Nombre inválido en la acción resuelta');
      }
    }
    if (metodo === 'constructor') {
      throw internal('No se puede ejecutar el constructor');
    }

    const key = `${subsistema}_${clase}`;
    const ruta = boMap.get(key);
    if (ruta === undefined) throw internal(`Clase no registrada: ${key}`);

    let Clase = claseCache.get(key);
    if (Clase === undefined) {
      const modulo = (await import(pathToFileURL(ruta).href)) as Record<string, unknown>;
      Clase = modulo[clase];
      if (typeof Clase !== 'function') throw internal(`Export inválido para la clase ${key}`);
      claseCache.set(key, Clase);
    }

    const Constructor = Clase as BoConstructor;
    if (!Object.prototype.hasOwnProperty.call(Constructor.prototype, metodo)) {
      throw internal(`Método no propio del prototipo: ${key}.${metodo}`);
    }

    const instancia = new Constructor(deps.db, userContext);
    const ejecutar = instancia[metodo];
    if (typeof ejecutar !== 'function') throw internal(`El método ${metodo} no es una función`);
    return await (ejecutar as (params: unknown) => unknown).call(instancia, params);
  };

  return {
    refreshBo,
    loadCaches,
    resolveAction,
    isAllowed,
    executeMethod,
    get boMap() {
      return boMap;
    },
    get actionMap() {
      return actionMap;
    },
    get permissionMethodMap() {
      return permissionMethodMap;
    },
    get claseCache() {
      return claseCache;
    },
  };
};

declare module 'fastify' {
  interface FastifyInstance {
    /** Motor de reflexión y cachés RBAC, decorado por `buildApp`. */
    security: Security;
    /** Cliente gRPC de `cache-service`, decorado por `buildApp` (005). */
    cache: CacheClient;
  }
  interface FastifyRequest {
    /** Contexto del usuario, fijado por `verifyJwt` (Art. 4.5). */
    userContext?: UserContext;
    /** Claims mínimos del access token, fijados por `verifyJwt` (005, Q2). */
    accessClaims?: AccessClaims;
    /** Acción resuelta, fijada por `authRbac`. */
    actionDescriptor?: ActionDescriptor;
  }
}
