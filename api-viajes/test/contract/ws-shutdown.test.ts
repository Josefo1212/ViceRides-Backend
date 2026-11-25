import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import type { Database } from '../../src/database/Database.js';
import type { AuthClient } from '../../src/grpc/AuthClient.js';
import type { CacheClient } from '../../src/grpc/CacheClient.js';
import { createLogger } from '../../src/lib/logger.js';
import type { JwtVerifier } from '../../src/services/JwtVerifier.js';

/**
 * T-011/AC-022: el plugin `@fastify/websocket` está registrado con
 * `handleProtocols` (solo `bearer`), `maxPayload` de 1 MiB y un `preClose` que
 * cierra las conexiones vivas con `1001` antes de `app.close()`. Así `SIGTERM`
 * termina con `0` aunque haya un cliente WS conectado.
 */
const build = () => {
  const app = buildApp({
    config: loadConfig(),
    db: {} as unknown as Database,
    logger: createLogger({ level: 'silent', serviceName: 'api-viajes-test' }),
    cache: {} as unknown as CacheClient,
    auth: {} as unknown as AuthClient,
    jwtVerifier: {} as unknown as JwtVerifier,
  });
  // Ruta temporal de eco: la autenticación real de `/ws/viajes` llega en T-012.
  // Se registra en un plugin posterior al de WS para que `onRoute` lo transforme.
  void app.register(async (f) => {
    f.get('/ws/shutdown-test', { websocket: true }, (socket) => {
      socket.on('message', (mensaje) => socket.send(mensaje));
    });
  });
  return app;
};

/** Cliente global de Node: `protocols` en forma de arreglo (uno por valor). */
const conectar = (url: string, protocolos?: string[]): Promise<WebSocket> => {
  const cliente = new WebSocket(url, protocolos);
  return new Promise((resolve, reject) => {
    cliente.addEventListener('open', () => resolve(cliente), { once: true });
    cliente.addEventListener('error', () => reject(new Error('upgrade WS rechazado')), {
      once: true,
    });
  });
};

describe('registro de @fastify/websocket (T-011)', () => {
  it('AC-022: preClose cierra con 1001 al cliente conectado y app.close() resuelve', async () => {
    const app = build();
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const cliente = await conectar(address.replace('http://', 'ws://') + '/ws/shutdown-test', [
      'bearer',
      'token-de-prueba',
    ]);
    const cierre = new Promise<number>((resolve) => {
      cliente.addEventListener('close', (evento) => resolve(evento.code), { once: true });
    });

    await app.close();

    expect(await cierre).toBe(1001);
  });
});
