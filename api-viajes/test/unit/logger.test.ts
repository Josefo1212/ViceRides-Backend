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
 * FR-018: el logger redacta secretos (contraseñas, tokens, hashes de token y
 * claves) tanto en el nivel raíz como anidados y en las cabeceras HTTP, sin
 * dejar pasar el valor original.
 */
describe('lib/logger', () => {
  it('FR-018: redacta cabeceras y claves sensibles y no filtra los valores', () => {
    const { destination, salida } = capturar();
    const logger = createLogger({
      level: 'info',
      serviceName: 'api-viajes',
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
        anidado: { token: 'valor-secreto' },
      },
      'prueba',
    );

    const linea = salida();
    expect(linea).not.toContain('valor-secreto');
    expect(linea).toContain('[REDACTED]');
  });
});
