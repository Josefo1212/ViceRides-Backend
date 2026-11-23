import net from 'node:net';

/** Puertos HTTP y gRPC que `pnpm dev` necesita libres para arrancar el stack. */
const PUERTOS = [
  { puerto: 3000, servicio: 'gateway (traductor)' },
  { puerto: 3001, servicio: 'auth-service HTTP' },
  { puerto: 3002, servicio: 'api-viajes HTTP' },
  { puerto: 3004, servicio: 'cache-service HTTP' },
  { puerto: 50051, servicio: 'auth-service gRPC' },
  { puerto: 50052, servicio: 'cache-service gRPC' },
  { puerto: 50053, servicio: 'api-viajes gRPC' },
];

/**
 * Un intento de `listen` exclusivo detecta tanto enlaces en `0.0.0.0` como en
 * `127.0.0.1`, sin depender de herramientas externas ni de ProcessTitle.
 */
const estaOcupado = (puerto) =>
  new Promise((resolve) => {
    const servidor = net.createServer();
    servidor.once('error', () => resolve(true));
    servidor.listen({ host: '127.0.0.1', port: puerto, exclusive: true }, () =>
      servidor.close(() => resolve(false)),
    );
  });

const ocupados = [];
for (const { puerto, servicio } of PUERTOS) {
  if (await estaOcupado(puerto)) ocupados.push(`${puerto} (${servicio})`);
}

if (ocupados.length > 0) {
  console.error(`[dev] Puertos ocupados: ${ocupados.join(', ')}.`);
  console.error(
    '[dev] Ya hay un stack levantado. Usa el existente o detén `pnpm dev` y `docker compose down` antes de arrancar otro.',
  );
  process.exit(1);
}
