import { readFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Cada servicio dueño de su puerto: se lee de su `.env` local y, si no existe
 * (clone limpio), de su `.env.example`. Los defaults solo cubren ambos archivos
 * ausentes y deben coincidir con `src/config/env.ts`.
 */
const PROYECTOS = [
  { directorio: 'gateway', nombre: 'gateway (traductor)', defaults: { HOST: '127.0.0.1', PORT: '3000' } },
  { directorio: 'auth-service', nombre: 'auth-service', defaults: { HOST: '0.0.0.0', PORT: '3001', GRPC_PORT: '50051' } },
  { directorio: 'api-viajes', nombre: 'api-viajes', defaults: { HOST: '0.0.0.0', PORT: '3002', GRPC_PORT: '50053' } },
  { directorio: 'api-delivery', nombre: 'api-delivery', defaults: { HOST: '0.0.0.0', PORT: '3003', GRPC_PORT: '50054' } },
  { directorio: 'cache-service', nombre: 'cache-service', defaults: { HOST: '0.0.0.0', PORT: '3004', GRPC_PORT: '50052' } },
];

const contenidoDe = (directorio) => {
  for (const archivo of ['.env', '.env.example']) {
    try {
      return readFileSync(join(REPO_ROOT, directorio, archivo), 'utf8');
    } catch {
      // Se prueba el siguiente archivo.
    }
  }
  return '';
};

const valorDe = (contenido, clave, fallback) => {
  const linea = contenido.split(/\r?\n/).find((candidata) => candidata.startsWith(`${clave}=`));
  return linea === undefined ? fallback : linea.slice(clave.length + 1).trim().replace(/^['"]|['"]$/g, '');
};

const puertosDe = PROYECTOS.flatMap(({ directorio, nombre, defaults }) => {
  const contenido = contenidoDe(directorio);
  const host = valorDe(contenido, 'HOST', defaults.HOST);
  const http = Number(valorDe(contenido, 'PORT', defaults.PORT));
  const resultado = [{ host, puerto: http, nombre: `${nombre} HTTP (${http})` }];
  if (defaults.GRPC_PORT !== undefined) {
    const grpc = Number(valorDe(contenido, 'GRPC_PORT', defaults.GRPC_PORT));
    resultado.push({ host, puerto: grpc, nombre: `${nombre} gRPC (${grpc})` });
  }
  return resultado;
});

/** Un `listen` exclusivo detecta enlaces tanto en `0.0.0.0` como en una IP concreta. */
const estaOcupado = ({ host, puerto }) =>
  new Promise((resolve) => {
    const servidor = net.createServer();
    servidor.once('error', () => resolve(true));
    servidor.listen({ host, port: puerto, exclusive: true }, () => servidor.close(() => resolve(false)));
  });

const ocupados = [];
for (const destino of puertosDe) {
  if (await estaOcupado(destino)) ocupados.push(destino.nombre);
}

if (ocupados.length > 0) {
  console.error(`[dev] Puertos ocupados: ${ocupados.join(', ')}.`);
  console.error(
    '[dev] Ya hay un stack levantado. Usa el existente o detén `pnpm dev` y `docker compose down` antes de arrancar otro.',
  );
  process.exit(1);
}
