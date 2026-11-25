import type { FastifyPluginAsync } from 'fastify';
import { ErrorNegocio } from '../errors/ErrorNegocio.js';

/**
 * Estado compartido entre el arranque (`index.ts`) y `/readyz`. Solo cambia a
 * `true` tras conectar MongoDB, crear los índices y cargar el JWKS (FR-013).
 */
export interface Readiness {
  ready: boolean;
}

/** `/healthz` responde mientras el proceso vive; `/readyz` refleja el arranque. */
export const createHealthRoutes =
  (readiness: Readiness): FastifyPluginAsync =>
  async (app) => {
    app.get('/healthz', async () => ({ status: 'ok' }));

    app.get('/readyz', async () => {
      if (!readiness.ready) throw ErrorNegocio.serviceNotReady();
      return { status: 'ready' };
    });
  };
