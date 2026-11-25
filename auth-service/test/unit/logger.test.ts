import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/lib/logger.js';

/** Sumidero en memoria: captura las líneas JSON que pino escribiría a stdout. */
const capturar = (): { destination: { write(msg: string): void }; salida: () => string } => {
  const lineas: string[] = [];
  return {
    destination: { write: (msg) => lineas.push(msg) },
    salida: () => lineas.join(''),
  };
};

/**
 * AC-006 (unidad): el logger redacta secretos (contraseñas, tokens, hashes de
 * token, claves y la credencial interna) tanto en el nivel raíz como anidados y
 * en las cabeceras HTTP, sin dejar pasar el valor original (FR-007, FR-008).
 */
describe('lib/logger', () => {
  it('AC-006: redacta cabeceras y claves sensibles y no filtra los valores', () => {
    const { destination, salida } = capturar();
    const logger = createLogger({
      level: 'info',
      serviceName: 'auth-service',
      destination,
    });

    logger.info(
      {
        req: {
          headers: { authorization: 'Bearer valor-secreto', cookie: 'refresh=valor-secreto' },
        },
        res: { headers: { 'set-cookie': 'refresh=valor-secreto' } },
        password: 'valor-secreto',
        token: 'valor-secreto',
        accessToken: 'valor-secreto',
        refreshToken: 'valor-secreto',
        passwordHash: 'valor-secreto',
        password_hash: 'valor-secreto',
        tokenHash: 'valor-secreto',
        token_hash: 'valor-secreto',
        privateKey: 'valor-secreto',
        CACHE_ADMIN_TOKEN: 'valor-secreto',
        anidado: { password: 'valor-secreto', refreshToken: 'valor-secreto' },
      },
      'prueba de redacción',
    );

    const texto = salida();
    expect(texto).not.toContain('valor-secreto');
    expect(texto).toContain('[REDACTED]');
    expect(texto).toContain('auth-service');
  });

  it('AC-006: conserva los campos no sensibles', () => {
    const { destination, salida } = capturar();
    const logger = createLogger({
      level: 'info',
      serviceName: 'auth-service',
      destination,
    });

    logger.info({ requestId: 'req-1', userId: 'u-1' }, 'ok');

    const texto = salida();
    expect(texto).toContain('req-1');
    expect(texto).toContain('u-1');
  });
});
