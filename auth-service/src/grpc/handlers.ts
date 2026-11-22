import * as grpc from '@grpc/grpc-js';
import type { ContextoUsuario, PersonaContexto, Usuario } from '../bo/Session/Usuario.js';
import type { Logger } from '../lib/logger.js';
import { resolveRequestId } from '../lib/requestId.js';
import type { JwtService } from '../services/JwtService.js';
import {
  type GetJwksRequest,
  type GetJwksResponse,
  type GetPersonasContextRequest,
  type GetPersonasContextResponse,
  type GetUserContextRequest,
  type GetUserContextResponse,
} from './authProto.js';

export interface HandlerDeps {
  readonly jwt: JwtService;
  readonly usuario: Usuario;
  readonly logger: Logger;
}

// Tipo (no interfaz) para que sea asignable a la firma con índice de
// `grpc.UntypedServiceImplementation` al registrarlo con `server.addService`.
export type AuthHandlers = {
  GetUserContext: grpc.handleUnaryCall<GetUserContextRequest, GetUserContextResponse>;
  GetJwks: grpc.handleUnaryCall<GetJwksRequest, GetJwksResponse>;
  GetPersonasContext: grpc.handleUnaryCall<GetPersonasContextRequest, GetPersonasContextResponse>;
};

const isBlank = (value: string): boolean => value.trim() === '';

/**
 * `x-request-id` correlacionable de la metadata gRPC (Art. 7.3): se acepta si es
 * una cadena válida y, si falta o no lo es, se genera un uuid (FR-013).
 */
const requestIdDe = (metadata: grpc.Metadata): string => {
  const raw = metadata.get('x-request-id')[0];
  return resolveRequestId(typeof raw === 'string' ? raw : undefined);
};

/** Respuesta para un usuario inexistente (FR-006): `found = false`, resto vacío. */
const notFound = (userId: string): GetUserContextResponse => ({
  found: false,
  userId,
  email: '',
  ciudadId: 0,
  ciudad: '',
  entidadFederal: '',
  active: false,
  profiles: [],
  personaId: '',
  fullName: '',
});

/** Mapea el contexto del BO (inglés `camelCase`) al mensaje del proto (Art. 4.4). */
const toResponse = (contexto: ContextoUsuario): GetUserContextResponse => ({
  found: true,
  userId: contexto.userId,
  email: contexto.email,
  ciudadId: contexto.ciudadId,
  ciudad: contexto.ciudad,
  entidadFederal: contexto.entidadFederal,
  active: contexto.active,
  profiles: contexto.perfiles.map((perfil) => ({ id: perfil.id, name: perfil.name })),
  personaId: contexto.personaId,
  fullName: contexto.fullName,
});

/** Mapea el contexto en lote del BO al mensaje del proto (Art. 4.4). */
const toPersonaContext = (
  contexto: PersonaContexto,
): GetPersonasContextResponse['personas'][number] => ({
  found: contexto.found,
  personaId: contexto.personaId,
  userId: contexto.userId,
  email: contexto.email,
  fullName: contexto.fullName,
  active: contexto.active,
  ciudadId: contexto.ciudadId,
});

/**
 * Handlers finos de los dos RPC (NFR-003): validan la entrada, delegan en el BO
 * `Session.Usuario` (contexto) y en el `JwtService` (JWKS), y mapean al proto.
 * Los mensajes de error son constantes y genéricos; nunca exponen detalle ni
 * material sensible (FR-012).
 */
export const createHandlers = (deps: HandlerDeps): AuthHandlers => {
  const rejectInvalid = <Res>(callback: grpc.sendUnaryData<Res>): void => {
    callback({ code: grpc.status.INVALID_ARGUMENT, message: 'invalid argument' });
  };

  const rejectInternal = <Res>(
    rpc: string,
    requestId: string,
    error: unknown,
    callback: grpc.sendUnaryData<Res>,
  ): void => {
    deps.logger.error({ err: error, rpc, requestId }, 'fallo al atender un RPC de identidad');
    callback({ code: grpc.status.INTERNAL, message: 'internal error' });
  };

  return {
    GetUserContext: async (call, callback) => {
      const requestId = requestIdDe(call.metadata);
      const { userId } = call.request;
      deps.logger.debug({ rpc: 'GetUserContext', requestId }, 'RPC GetUserContext');
      if (isBlank(userId)) {
        rejectInvalid(callback);
        return;
      }
      try {
        const contexto = await deps.usuario.obtenerContexto(userId);
        callback(null, contexto === undefined ? notFound(userId) : toResponse(contexto));
      } catch (error) {
        rejectInternal('GetUserContext', requestId, error, callback);
      }
    },

    GetPersonasContext: async (call, callback) => {
      const requestId = requestIdDe(call.metadata);
      const personaIds = call.request.personaIds ?? [];
      deps.logger.debug(
        { rpc: 'GetPersonasContext', requestId, total: personaIds.length },
        'RPC GetPersonasContext',
      );
      if (personaIds.length === 0 || personaIds.some(isBlank)) {
        rejectInvalid(callback);
        return;
      }
      try {
        const personas = await deps.usuario.obtenerContextos(personaIds);
        callback(null, { personas: personas.map(toPersonaContext) });
      } catch (error) {
        rejectInternal('GetPersonasContext', requestId, error, callback);
      }
    },

    GetJwks: async (call, callback) => {
      const requestId = requestIdDe(call.metadata);
      deps.logger.debug({ rpc: 'GetJwks', requestId }, 'RPC GetJwks');
      try {
        const jwks = await deps.jwt.jwks();
        callback(null, { jwksJson: JSON.stringify(jwks) });
      } catch (error) {
        rejectInternal('GetJwks', requestId, error, callback);
      }
    },
  };
};
