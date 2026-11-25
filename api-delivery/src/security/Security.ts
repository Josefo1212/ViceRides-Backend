import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// Trae `fastify` al programa para poder ampliar su módulo (Art. 4.5).
import type {} from 'fastify';
import type { Database } from '../database/Database.js';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';
import type { AuthClient } from '../grpc/AuthClient.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import type { AccessClaims, UserContext } from '../lib/context.js';
import type { JwtVerifier } from '../services/JwtVerifier.js';

/**
 * Motor de reflexión de `api-delivery` (Art. 4.5).
 *
 * `refreshBo()` registra las clases `<Subsistema>/<Clase>` de `src/bo/`;
 * `executeMethod()` instancia `new Clase(db, userContext)` y ejecuta el método.
 * El RBAC y las revocaciones **no** viven aquí: los decide `cache-service` por
 * gRPC (Art. 3.3). El servicio solo conserva el `BoMap`/`ClaseCache` (código,
 * no estado de sesión) y queda sin estado (Art. 1.4). Nunca recibe `request`
 * ni `reply` de Fastify.
 */

/** Acción resuelta por `cache-service`; nunca proviene de la entrada del cliente. */
export interface ActionDescriptor {
  readonly subsistema: string;
  readonly clase: string;
  readonly metodo: string;
}

/** Nombres de subsistema/clase/método (Art. 3.3). */
const NAME_PATTERN = /^[A-Za-z0-9]+$/;
/** Archivo de clase en PascalCase (`Contexto.ts`); excluye `loader.ts` y auxiliares. */
const CLASE_FILE_PATTERN = /^([A-Z][A-Za-z0-9]*)\.(?:ts|js)$/;

export interface SecurityDeps {
  readonly db: Database;
  /** Raíz de los BO; por defecto `../bo` respecto a este módulo (`src/` o `dist/`). */
  readonly boRoot?: string;
}

export interface Security {
  /** Escanea `bo/` y registra `<Subsistema>_<Clase>` → ruta en `BoMap` (FR-008). */
  refreshBo(): void;
  /** Instancia el BO y ejecuta el método por reflexión (FR-008). */
  executeMethod(
    descriptor: ActionDescriptor,
    params: unknown,
    userContext: UserContext,
  ): Promise<unknown>;
  readonly boMap: ReadonlyMap<string, string>;
  readonly claseCache: ReadonlyMap<string, unknown>;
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

  const executeMethod = async (
    descriptor: ActionDescriptor,
    params: unknown,
    userContext: UserContext,
  ): Promise<unknown> => {
    const { subsistema, clase, metodo } = descriptor;

    // Validación y bloqueo ANTES de cualquier import(): un descriptor corruptor
    // nunca llega al cargador de módulos (AC-010/AC-011).
    for (const nombre of [subsistema, clase, metodo]) {
      if (!NAME_PATTERN.test(nombre)) throw internal('Nombre inválido en la acción resuelta');
    }
    if (metodo === 'constructor') throw internal('No se puede ejecutar el constructor');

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
    // Método de clase (prototipo), nunca flecha de instancia (Art. 4.5).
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
    executeMethod,
    get boMap() {
      return boMap;
    },
    get claseCache() {
      return claseCache;
    },
  };
};

declare module 'fastify' {
  interface FastifyInstance {
    /** Motor de reflexión, decorado por `buildApp` (Art. 4.5). */
    security: Security;
    /** Cliente gRPC de `cache-service`, decorado por `buildApp` (Art. 3.7). */
    cache: CacheClient;
    /** Cliente gRPC de `auth-service`, decorado por `buildApp` (Art. 3.2). */
    auth: AuthClient;
    /** Verificador local del JWT, decorado por `buildApp` (Art. 3.2). */
    jwtVerifier: JwtVerifier;
  }
  interface FastifyRequest {
    /** Contexto del usuario, fijado por `verifyJwt` (Art. 4.5). */
    userContext?: UserContext;
    /** Claims mínimos del access token, fijados por `verifyJwt` (Art. 3.3). */
    accessClaims?: AccessClaims;
    /** Acción resuelta, fijada por `authRbac` (Art. 3.3). */
    actionDescriptor?: ActionDescriptor;
  }
}
