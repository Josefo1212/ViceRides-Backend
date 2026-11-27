import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as dormir } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

// Sin daemon de Docker no se puede levantar Nginx; se omiten, no se confunden
// con un fallo del traductor o de los servicios.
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
const requireFrom = (servicio) => createRequire(join(REPO_ROOT, servicio, 'package.json'));

const leerEnv = (servicio, nombre) => {
  const fs = requireFrom(servicio)('fs');
  const texto = fs.readFileSync(join(REPO_ROOT, servicio, '.env'), 'utf8');
  const fila = texto.split('\n').find((linea) => linea.startsWith(`${nombre}=`));
  if (fila === undefined) return undefined;
  let valor = fila.slice(nombre.length + 1).trim();
  if (
    (valor.startsWith("'") && valor.endsWith("'")) ||
    (valor.startsWith('"') && valor.endsWith('"'))
  ) {
    valor = valor.slice(1, -1);
  }
  return valor;
};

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
let gatewayProceso;
let gatewayTemporal;
let translatorProceso;
let translatorPort;
let gatewayPort;
let authPort;
let viajesPort;
let token;

const iniciar = (servicio, variables) => {
  const proceso = spawn(process.execPath, ['dist/index.js'], {
    cwd: join(REPO_ROOT, servicio),
    env: { ...process.env, ...variables },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let traza = '';
  proceso.stdout.on('data', (trozo) => (traza += trozo.toString()));
  proceso.stderr.on('data', (trozo) => (traza += trozo.toString()));
  servicios.push({ servicio, proceso, traza: () => traza });
  return proceso;
};

const firmarToken = async () => {
  const requireAuth = requireFrom('auth-service');
  const { SignJWT, importPKCS8 } = await import(pathToFileURL(requireAuth.resolve('jose')).href);
  const clave = await importPKCS8(
    leerEnv('auth-service', 'JWT_PRIVATE_KEY').replace(/\\n/g, '\n'),
    'EdDSA',
  );
  const { Client } = requireAuth('pg');
  const db = new Client({ connectionString: leerEnv('auth-service', 'DATABASE_URL') });
  await db.connect();
  const { rows } = await db.query("SELECT id FROM perfil WHERE nombre_perfil = 'Pasajero'");
  await db.end();

  return await new SignJWT({
    email: 'gateway-it@example.com',
    perfiles: [rows[0].id],
  })
    .setProtectedHeader({ alg: 'EdDSA', kid: leerEnv('auth-service', 'JWT_KID'), typ: 'JWT' })
    .setSubject(randomUUID())
    .setJti(randomUUID())
    .setIssuer(leerEnv('auth-service', 'JWT_ISSUER'))
    .setAudience(leerEnv('auth-service', 'JWT_AUDIENCE'))
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(clave);
};

const iniciarGateway = () => {
  const configuracion = execFileSync('envsubst', [VARIABLES], {
    input: readFileSync(TEMPLATE, 'utf8'),
    env: {
      ...process.env,
      PORT: String(gatewayPort),
      AUTH_UPSTREAM: `127.0.0.1:${authPort}`,
      VIAJES_UPSTREAM: `127.0.0.1:${viajesPort}`,
      DELIVERY_UPSTREAM: '127.0.0.1:3003',
      GATEWAY_UPSTREAM_HOST: '127.0.0.1',
      GATEWAY_UPSTREAM_PORT: String(translatorPort),
    },
    encoding: 'utf8',
  });
  gatewayTemporal = mkdtempSync(join(tmpdir(), 'vicerides-gateway-'));
  const archivo = join(gatewayTemporal, 'gateway.conf');
  writeFileSync(archivo, configuracion);
  gatewayProceso = spawn(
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
  let traza = '';
  gatewayProceso.stdout.on('data', (trozo) => (traza += trozo.toString()));
  gatewayProceso.stderr.on('data', (trozo) => (traza += trozo.toString()));
  gatewayProceso.traza = () => traza;
  return gatewayProceso;
};

const detenerGateway = async () => {
  if (gatewayProceso === undefined || gatewayProceso.exitCode !== null) return 0;
  gatewayProceso.kill('SIGTERM');
  const codigo = await new Promise((resolver) => gatewayProceso.once('exit', resolver));
  rmSync(gatewayTemporal, { recursive: true, force: true });
  return codigo;
};

const detenerTraductor = async () => {
  if (translatorProceso === undefined || translatorProceso.exitCode !== null) return 0;
  translatorProceso.kill('SIGTERM');
  return await new Promise((resolver) => translatorProceso.once('exit', resolver));
};

before(async () => {
  if (!dockerDisponible) return;
  execFileSync('pnpm', ['--dir', GATEWAY_ROOT, 'run', 'build'], { encoding: 'utf8' });

  const cacheGrpc = await puertoLibre();
  const cacheHttp = await puertoLibre();
  authPort = await puertoLibre();
  const authGrpc = await puertoLibre();
  viajesPort = await puertoLibre();
  const viajesGrpc = await puertoLibre();
  translatorPort = await puertoLibre();
  gatewayPort = await puertoLibre();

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
    LOG_LEVEL: 'info',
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

  token = await firmarToken();
  iniciarGateway();
  await esperar(`http://127.0.0.1:${gatewayPort}/healthz`);
});

after(async () => {
  if (!dockerDisponible) return;
  const codigo = await detenerGateway();
  if (codigo !== 0) {
    console.error('El gateway terminó con', codigo, gatewayProceso?.traza().slice(-2000));
  }
  await detenerTraductor();
  for (const item of servicios.reverse()) {
    if (item.proceso.exitCode === null) {
      item.proceso.kill('SIGTERM');
      const salida = await new Promise((resolver) => item.proceso.once('exit', resolver));
      if (salida !== 0) {
        console.error(`${item.servicio} terminó con ${salida}:\n${item.traza().slice(-2000)}`);
      }
    }
  }
});

testConDocker(
  'AC-002/AC-003/AC-008: prefijo eliminado, health y respuestas idénticas',
  async () => {
    const base = `http://127.0.0.1:${gatewayPort}`;

    const propio = await fetch(`${base}/healthz`);
    assert.equal(propio.status, 200);
    assert.deepEqual(await propio.json(), { status: 'ok' });

    const auth = await fetch(`${base}/api/auth/healthz`);
    assert.equal(auth.status, 200);
    assert.deepEqual(await auth.json(), { status: 'ok' });

    const viajes = await fetch(`${base}/api/viajes/healthz`);
    assert.equal(viajes.status, 200);
    assert.deepEqual(await viajes.json(), { status: 'ok' });

    const raiz = await fetch(`${base}/`);
    assert.equal(raiz.status, 503);
    assert.match(raiz.headers.get('content-type'), /application\/problem\+json/);
    assert.equal((await raiz.json()).code, 'SERVICE_UNAVAILABLE');

    const delivery = await fetch(`${base}/api/delivery/pedidos`);
    assert.equal(delivery.status, 503);
    assert.equal((await delivery.json()).code, 'SERVICE_UNAVAILABLE');

    const cache = await fetch(`${base}/api/cache/x`);
    assert.equal(cache.status, 404);

    const cuerpo = JSON.stringify({ action: 'LIST_MY_TRIPS', params: { page: 1, pageSize: 1 } });
    const cabeceras = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'x-request-id': 'req-gateway-abc',
    };
    const porGateway = await fetch(`${base}/api/viajes/execute`, {
      method: 'POST',
      headers: cabeceras,
      body: cuerpo,
    });
    const directo = await fetch(`http://127.0.0.1:${viajesPort}/execute`, {
      method: 'POST',
      headers: cabeceras,
      body: cuerpo,
    });
    assert.equal(porGateway.status, 200);
    assert.equal(directo.status, 200);
    assert.deepEqual(await porGateway.json(), await directo.json());

    await dormir(150);
    const trazaViajes = servicios.find((item) => item.servicio === 'api-viajes').traza();
    assert.match(trazaViajes, /req-gateway-abc/);
  },
);

testConDocker('AC-004: el gateway reenvía el upgrade WebSocket', async () => {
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
});

testConDocker('AC-006: sin x-request-id el gateway genera uno', async () => {
  const respuesta = await fetch(`http://127.0.0.1:${gatewayPort}/api/auth/healthz`);
  assert.equal(respuesta.status, 200);
  assert.match(respuesta.headers.get('x-request-id') ?? '', /^[A-Za-z0-9._-]+$/);
});

testConDocker('AC-005: exceder el límite responde 429 con Retry-After y problem+json', async () => {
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

testConDocker('AC-009: SIGTERM apaga el gateway de forma ordenada', async () => {
  const codigo = await detenerGateway();
  assert.equal(codigo, 0);
});
