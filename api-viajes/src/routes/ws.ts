import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { bind, loadQueryCatalog, requireQuery } from '../bo/Trips/loader.js';
import type { Database } from '../database/Database.js';
import type { AuthClient } from '../grpc/AuthClient.js';
import type { CacheClient } from '../grpc/CacheClient.js';
import { Reason } from '../grpc/proto.js';
import { type EventBus, type TripEvent } from '../lib/events.js';
import type { Logger } from '../lib/logger.js';
import type { JwtVerifier } from '../services/JwtVerifier.js';

/**
 * Ruta WS del ciclo de viaje (spec 014, FR-011…FR-013).
 *
 * La identidad **nunca** la elige el cliente: se deriva del JWT recibido en
 * `Sec-WebSocket-Protocol: bearer, <token>` y se valida también la revocación
 * con `GET_MY_CONTEXT` (action ya existente). Solo se suscribe a las salas
 * `user:<usuarioId>` y, si corresponde, `driver:<conductorId>`. La sala
 * `trip:<id>` sigue disponible en el bus, pero el cliente no puede pedirla:
 * requeriría comprobar propiedad con el BO y no hay contrato de suscripción.
 */

/** Catálogo de `Trips`: la única SQL permitida es la declarada en `queries.yaml`. */
const QUERIES = loadQueryCatalog(
  fileURLToPath(new URL('../bo/Trips/queries.yaml', import.meta.url)),
);

/** Superficie mínima del socket que necesita el cierre y el envío. */
interface WsSocket {
  readonly readyState: number;
  close(code?: number, reason?: string): void;
  send(data: string): void;
  on(event: 'close' | 'error', listener: () => void): void;
}

interface WsIdentity {
  readonly userId: string;
  readonly driverId?: string;
}

/** Token leído en `preValidation`, nunca registrado ni expuesto al cliente. */
const tokens = new WeakMap<FastifyRequest, string | undefined>();

/**
 * `errorHandler` del plugin WS: los fallos internos se registran con
 * `requestId` y cierran con 1011, sin token ni detalle en el motivo. Las
 * denegaciones de política cierran con 1008 desde `autenticar` (AC-016).
 */
export const wsErrorHandler = (error: Error, socket: WsSocket, request: FastifyRequest): void => {
  request.log.error({ err: error, requestId: request.id }, 'fallo en WebSocket');
  socket.close(1011, 'Internal Error');
};

export interface WsRoutesOptions {
  readonly db: Database;
  readonly auth: AuthClient;
  readonly cache: CacheClient;
  readonly jwtVerifier: JwtVerifier;
  readonly logger: Logger;
  readonly bus: EventBus;
}

/**
 * `preValidation` del upgrade: extrae el JWT del subprotocolo. La verificación
 * completa ocurre en el handler (donde está el socket) para poder cerrar con
 * **1008** sin suscribir ninguna sala (AC-016).
 */
const extraerToken =
  () =>
  async (request: FastifyRequest): Promise<void> => {
    const cabecera = request.headers['sec-websocket-protocol'];
    const valores = typeof cabecera === 'string' ? cabecera.split(',').map((v) => v.trim()) : [];
    const valido =
      valores.length === 2 && valores[0]?.toLowerCase() === 'bearer' && valores[1] !== '';
    tokens.set(request, valido ? (valores[1] as string) : undefined);
  };

/** Verifica firma, revocación y sala del conductor; `undefined` ⇒ socket cerrado. */
const autenticar = async (
  options: WsRoutesOptions,
  socket: WsSocket,
  request: FastifyRequest,
): Promise<WsIdentity | undefined> => {
  const token = tokens.get(request);
  if (token === undefined) {
    socket.close(1008, 'Policy Violation');
    return undefined;
  }

  let claims;
  try {
    claims = await options.jwtVerifier.verify(token);
  } catch {
    socket.close(1008, 'Policy Violation');
    return undefined;
  }

  try {
    const resultado = await options.cache.resolveAndAuthorize({
      jti: claims.jti,
      userId: claims.sub,
      iat: claims.iat,
      perfilIds: [...claims.perfiles],
      action: 'GET_MY_CONTEXT',
    });
    if (!resultado.allowed || resultado.reason !== Reason.OK) {
      socket.close(1008, 'Policy Violation');
      return undefined;
    }
  } catch (error) {
    options.logger.error(
      { err: error, requestId: request.id },
      'cache-service no disponible en upgrade WS',
    );
    socket.close(1008, 'Policy Violation');
    return undefined;
  }

  request.userContext = {
    usuarioId: claims.sub,
    email: claims.email,
    perfiles: [...claims.perfiles],
    requestId: request.id,
  };
  request.accessClaims = { jti: claims.jti, iat: claims.iat };

  try {
    const contexto = await options.auth.getUserContext({ userId: claims.sub });
    if (!contexto.found || contexto.personaId === '') {
      return { userId: claims.sub };
    }
    const consulta = requireQuery(QUERIES, 'ObtenerConductorPorPersonaId');
    const { rows } = await options.db.query<{ id: string }>(
      consulta.sql,
      bind(consulta, { personaId: contexto.personaId }),
    );
    const driverId = rows[0]?.id;
    return { userId: claims.sub, ...(driverId === undefined ? {} : { driverId }) };
  } catch (error) {
    options.logger.error(
      { err: error, requestId: request.id },
      'no se pudo resolver la sala del conductor',
    );
    socket.close(1008, 'Policy Violation');
    return undefined;
  }
};

/** Envía el envelope ya serializado solo si la conexión sigue abierta. */
const enviar = (socket: WsSocket, evento: TripEvent): void => {
  if (socket.readyState !== 1) return;
  try {
    socket.send(JSON.stringify(evento));
  } catch {
    // El bus ya aisla al listener; aquí solo se evita propagar el fallo.
  }
};

/** Registro de la ruta y conexión del bus compartido con los BO. */
export const wsRoutes = async (app: FastifyInstance, options: WsRoutesOptions): Promise<void> => {
  app.get(
    '/ws/viajes',
    { websocket: true, preValidation: extraerToken() },
    async (socket, request) => {
      const identidad = await autenticar(options, socket, request);
      if (identidad === undefined) return;

      const canales = [
        options.bus.subscribe(`user:${identidad.userId}`, (evento) => enviar(socket, evento)),
      ];
      if (identidad.driverId !== undefined) {
        canales.push(
          options.bus.subscribe(`driver:${identidad.driverId}`, (evento) => enviar(socket, evento)),
        );
      }
      const desuscribir = (): void => {
        for (const canal of canales.splice(0)) canal();
      };
      socket.on('close', desuscribir);
      socket.on('error', desuscribir);
    },
  );
};
