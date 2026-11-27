import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as dormir } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

// Sin daemon de Docker no se puede levantar Nginx; se omiten, no se confunden
// con un fallo del traductor o de api-viajes.
const dockerDisponible = (() => {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const testConDocker = dockerDisponible ? test : test.skip;

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GATEWAY_ROOT = join(REPO_ROOT, 'gateway');
const TEMPLATE = join(GATEWAY_ROOT, 'nginx.conf.template');
const NGINX_IMAGE = 'nginx:1.29-alpine';
const VARIABLES =
  '${PORT} ${AUTH_UPSTREAM} ${VIAJES_UPSTREAM} ${DELIVERY_UPSTREAM} ${GATEWAY_UPSTREAM_HOST} ${GATEWAY_UPSTREAM_PORT}';
const puertoLibre = () =>
  new Promise((resolver, rechazar) => {
    const servidor = createServer();
    servidor.once('error', rechazar);
    servidor.listen(0, '127.0.0.1', () => {
      const { port } = servidor.address();
      servidor.close(() => resolver(port));
    });
  });

const esperar = async (url, timeoutMs = 30_000) => {
  const limite = Date.now() + timeoutMs;
  let ultimo;
  while (Date.now() < limite) {
    try {
      const respuesta = await fetch(url);
      if (respuesta.ok) return respuesta;
      ultimo = new Error(`HTTP ${respuesta.status} en ${url}`);
    } catch (error) {
      ultimo = error;
    }
    await dormir(200);
  }
  throw ultimo ?? new Error(`timeout esperando ${url}`);
};

const servicios = [];
let nginxProceso;
let nginxTemporal;
let translatorProceso;
let gatewayPort;
let deliveryFalso;
let deliveryFalsoPort;

const iniciar = (servicio, variables) => {
  const proceso = spawn(process.execPath, ['dist/index.js'], {
    cwd: join(REPO_ROOT, servicio),
    env: { ...process.env, ...variables },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let traza = '';
  proceso.stdout.on('data', (trozo) => (traza += trozo.toString()));
  proceso.stderr.on('data', (trozo) => (traza += trozo.toString()));
  const item = { servicio, proceso, traza: () => traza };
  servicios.push(item);
  return item;
};

const detener = async (proceso) => {
  if (proceso === undefined || proceso.exitCode !== null) return 0;
  proceso.kill('SIGTERM');
  return await new Promise((resolver) => proceso.once('exit', resolver));
};

before(async () => {
  if (!dockerDisponible) return;
  execFileSync('pnpm', ['--dir', GATEWAY_ROOT, 'run', 'build'], { encoding: 'utf8' });

  const cacheGrpc = await puertoLibre();
  const cacheHttp = await puertoLibre();
  const authPort = await puertoLibre();
  const authGrpc = await puertoLibre();
  const viajesPort = await puertoLibre();
  const viajesGrpc = await puertoLibre();
  const translatorPort = await puertoLibre();
  gatewayPort = await puertoLibre();

  deliveryFalso = createHttpServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"status":"ok"}');
  });
  await new Promise((resolver) => deliveryFalso.listen(0, '127.0.0.1', resolver));
  deliveryFalsoPort = deliveryFalso.address().port;

  iniciar('cache-service', {
    PORT: String(cacheHttp),
    GRPC_PORT: String(cacheGrpc),
    HOST: '0.0.0.0',
    LOG_LEVEL: 'silent',
    CACHE_REFRESH_SECONDS: '0',
  });
  await esperar(`http://127.0.0.1:${cacheHttp}/readyz`);

  iniciar('auth-service', {
    PORT: String(authPort),
    GRPC_PORT: String(authGrpc),
    HOST: '0.0.0.0',
    LOG_LEVEL: 'silent',
    CACHE_GRPC_ADDRESS: `127.0.0.1:${cacheGrpc}`,
  });
  await esperar(`http://127.0.0.1:${authPort}/healthz`);

  iniciar('api-viajes', {
    PORT: String(viajesPort),
    GRPC_PORT: String(viajesGrpc),
    HOST: '0.0.0.0',
    LOG_LEVEL: 'silent',
    AUTH_GRPC_ADDRESS: `127.0.0.1:${authGrpc}`,
    CACHE_GRPC_ADDRESS: `127.0.0.1:${cacheGrpc}`,
  });
  await esperar(`http://127.0.0.1:${viajesPort}/healthz`);

  translatorProceso = spawn(process.execPath, ['dist/index.js'], {
    cwd: GATEWAY_ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(translatorPort),
      AUTH_GRPC_ADDRESS: `127.0.0.1:${authGrpc}`,
      VIAJES_GRPC_ADDRESS: `127.0.0.1:${viajesGrpc}`,
      GRPC_TIMEOUT_MS: '5000',
      LOG_LEVEL: 'silent',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await esperar(`http://127.0.0.1:${translatorPort}/healthz`);

  const configuracion = execFileSync('envsubst', [VARIABLES], {
    input: readFileSync(TEMPLATE, 'utf8'),
    env: {
      ...process.env,
      PORT: String(gatewayPort),
      AUTH_UPSTREAM: `127.0.0.1:${authPort}`,
      VIAJES_UPSTREAM: `127.0.0.1:${viajesPort}`,
      DELIVERY_UPSTREAM: `127.0.0.1:${deliveryFalsoPort}`,
      GATEWAY_UPSTREAM_HOST: '127.0.0.1',
      GATEWAY_UPSTREAM_PORT: String(translatorPort),
    },
    encoding: 'utf8',
  });
  nginxTemporal = mkdtempSync(join(tmpdir(), 'vicerides-gateway-edge-'));
  const archivo = join(nginxTemporal, 'gateway.conf');
  writeFileSync(archivo, configuracion);
  nginxProceso = spawn(
    'docker',
    [
      'run',
      '--rm',
      '--network',
      'host',
      '-v',
      `${archivo}:/etc/nginx/conf.d/gateway.conf:ro`,
      '--entrypoint',
      '/bin/sh',
      NGINX_IMAGE,
      '-c',
      "rm -f /etc/nginx/conf.d/default.conf && exec nginx -g 'daemon off;'",
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  await esperar(`http://127.0.0.1:${gatewayPort}/healthz`);
});

after(async () => {
  if (!dockerDisponible) return;
  await detener(nginxProceso);
  if (nginxTemporal !== undefined) rmSync(nginxTemporal, { recursive: true, force: true });
  await detener(translatorProceso);
  for (const item of servicios.reverse()) await detener(item.proceso);
  if (deliveryFalso !== undefined) {
    await new Promise((resolver) => deliveryFalso.close(resolver));
  }
});

testConDocker(
  'AC-106: el upgrade WebSocket se reenvía a api-viajes sin pasar por gRPC',
  async () => {
    const cabecera = await new Promise((resolver, rechazar) => {
      const socket = connect(gatewayPort, '127.0.0.1', () => {
        socket.write(
          'GET /api/viajes/ws/viajes HTTP/1.1\r\n' +
            'Host: 127.0.0.1\r\n' +
            'Connection: Upgrade\r\n' +
            'Upgrade: websocket\r\n' +
            'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
            'Sec-WebSocket-Version: 13\r\n' +
            'Sec-WebSocket-Protocol: bearer, token-invalido\r\n\r\n',
        );
      });
      let recibido = '';
      socket.on('data', (trozo) => {
        recibido += trozo.toString();
        if (recibido.includes('\r\n\r\n')) {
          socket.end();
          resolver(recibido);
        }
      });
      socket.on('error', rechazar);
      socket.setTimeout(8_000, () => {
        socket.destroy();
        rechazar(new Error('timeout esperando el upgrade'));
      });
    });
    assert.match(cabecera, /^HTTP\/1\.1 101/);
  },
);

testConDocker(
  'AC-108: x-request-id seguro se propaga; ausente o inseguro se regenera',
  async () => {
    const propagado = await fetch(`http://127.0.0.1:${gatewayPort}/api/auth/healthz`, {
      headers: { 'x-request-id': 'gw-edge-req.123' },
    });
    assert.equal(propagado.status, 200);
    assert.equal(propagado.headers.get('x-request-id'), 'gw-edge-req.123');

    for (const valor of [undefined, 'id con espacios']) {
      const respuesta = await fetch(`http://127.0.0.1:${gatewayPort}/api/auth/healthz`, {
        headers: valor === undefined ? {} : { 'x-request-id': valor },
      });
      assert.equal(respuesta.status, 200);
      const generado = respuesta.headers.get('x-request-id') ?? '';
      assert.match(generado, /^[A-Za-z0-9._-]+$/);
      assert.notEqual(generado, valor);
    }
  },
);

testConDocker(
  'AC-109: / y /api/cache/ permanecen cerrados; delivery y /healthz responden',
  async () => {
    const health = await fetch(`http://127.0.0.1:${gatewayPort}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok' });

    const respuesta = await fetch(`http://127.0.0.1:${gatewayPort}/`);
    assert.equal(respuesta.status, 503);
    assert.match(respuesta.headers.get('content-type'), /application\/problem\+json/);
    assert.equal((await respuesta.json()).code, 'SERVICE_UNAVAILABLE');

    const cache = await fetch(`http://127.0.0.1:${gatewayPort}/api/cache/`);
    assert.equal(cache.status, 404);

    // El prefijo delivery ya no está cerrado: apunta al HTTP de api-delivery.
    const delivery = await fetch(`http://127.0.0.1:${gatewayPort}/api/delivery/healthz`);
    assert.equal(delivery.status, 200);
  },
);

testConDocker('AC-107: exceder el límite responde 429 con Retry-After y problem+json', async () => {
  let excedida;
  for (let intento = 0; intento < 30; intento += 1) {
    const respuesta = await fetch(`http://127.0.0.1:${gatewayPort}/api/auth/healthz`);
    if (respuesta.status === 429) {
      excedida = respuesta;
      break;
    }
  }
  assert.ok(excedida, 'se esperaba una respuesta 429 tras exceder el umbral');
  assert.equal(excedida.headers.get('retry-after'), '60');
  assert.match(excedida.headers.get('content-type'), /application\/problem\+json/);
  const cuerpo = await excedida.json();
  assert.equal(cuerpo.status, 429);
  assert.equal(cuerpo.code, 'RATE_LIMITED');
});
