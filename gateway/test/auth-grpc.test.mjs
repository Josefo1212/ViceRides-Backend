import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as dormir } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

// Las pruebas que levantan Nginx necesitan el daemon de Docker. Si no está
// disponible se omiten con aviso en lugar de fallar por ECONNREFUSED.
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
let nginxProceso;
let nginxTemporal;
let translatorProceso;
let gatewayPort;
let authPort;
let translatorPort;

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

const tokenDePrueba = async () => {
  const requireAuth = requireFrom('auth-service');
  const { SignJWT, importPKCS8 } = await import(pathToFileURL(requireAuth.resolve('jose')).href);
  const clave = await importPKCS8(
    leerEnv('auth-service', 'JWT_PRIVATE_KEY').replace(/\\n/g, '\n'),
    'EdDSA',
  );
  const { Client } = requireAuth('pg');
  const db = new Client({ connectionString: leerEnv('auth-service', 'DATABASE_URL') });
  await db.connect();
  try {
    const idPasajero = await db.query("SELECT id FROM perfil WHERE nombre_perfil = 'Pasajero'");
    const usuario = await db.query(
      `SELECT u.id, p.email
         FROM usuario u
         JOIN persona p ON p.id = u.persona_id
         JOIN usuario_perfil up ON up.usuario_id = u.id
        WHERE u.activo = true AND up.perfil_id = $1
        LIMIT 1`,
      [idPasajero.rows[0].id],
    );
    assert.ok(usuario.rows[0], 'no hay usuario Pasajero activo en la BD de desarrollo');
    return await new SignJWT({
      email: usuario.rows[0].email,
      perfiles: [idPasajero.rows[0].id],
    })
      .setProtectedHeader({ alg: 'EdDSA', kid: leerEnv('auth-service', 'JWT_KID'), typ: 'JWT' })
      .setSubject(usuario.rows[0].id)
      .setJti(randomUUID())
      .setIssuer(leerEnv('auth-service', 'JWT_ISSUER'))
      .setAudience(leerEnv('auth-service', 'JWT_AUDIENCE'))
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(clave);
  } finally {
    await db.end();
  }
};

const iniciarNginx = () => {
  const configuracion = execFileSync('envsubst', [VARIABLES], {
    input: readFileSync(TEMPLATE, 'utf8'),
    env: {
      ...process.env,
      PORT: String(gatewayPort),
      AUTH_UPSTREAM: `127.0.0.1:${authPort}`,
      VIAJES_UPSTREAM: '127.0.0.1:3002',
      DELIVERY_UPSTREAM: '127.0.0.1:3003',
      GATEWAY_UPSTREAM_HOST: '127.0.0.1',
      GATEWAY_UPSTREAM_PORT: String(translatorPort),
    },
    encoding: 'utf8',
  });
  nginxTemporal = mkdtempSync(join(tmpdir(), 'vicerides-gateway-auth-'));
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
  return nginxProceso;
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
  authPort = await puertoLibre();
  const authGrpc = await puertoLibre();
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
    LOG_LEVEL: 'info',
    CACHE_GRPC_ADDRESS: `127.0.0.1:${cacheGrpc}`,
  });
  await esperar(`http://127.0.0.1:${authPort}/healthz`);

  translatorProceso = spawn(process.execPath, ['dist/index.js'], {
    cwd: GATEWAY_ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(translatorPort),
      AUTH_GRPC_ADDRESS: `127.0.0.1:${authGrpc}`,
      VIAJES_GRPC_ADDRESS: `127.0.0.1:${await puertoLibre()}`,
      GRPC_TIMEOUT_MS: '5000',
      LOG_LEVEL: 'silent',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await esperar(`http://127.0.0.1:${translatorPort}/healthz`);

  iniciarNginx();
  await esperar(`http://127.0.0.1:${gatewayPort}/healthz`);
});

after(async () => {
  if (!dockerDisponible) return;
  await detener(nginxProceso);
  if (nginxTemporal !== undefined) rmSync(nginxTemporal, { recursive: true, force: true });
  await detener(translatorProceso);
  for (const item of servicios.reverse()) await detener(item.proceso);
});

testConDocker(
  'AC-103: /api/auth/execute se traduce a gRPC y responde igual que el HTTP directo',
  async () => {
    const token = await tokenDePrueba();
    const cuerpo = JSON.stringify({ action: 'GET_MY_PROFILE', params: {} });
    const porGateway = await fetch(`http://127.0.0.1:${gatewayPort}/api/auth/execute`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'x-request-id': 'gw-auth-req',
      },
      body: cuerpo,
    });
    const directo = await fetch(`http://127.0.0.1:${authPort}/execute`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'x-request-id': 'direct-auth-req',
      },
      body: cuerpo,
    });

    assert.equal(porGateway.status, 200, await porGateway.clone().text());
    assert.equal(directo.status, 200, await directo.clone().text());
    assert.deepEqual(await porGateway.json(), await directo.json());
    assert.match(porGateway.headers.get('x-request-id') ?? '', /^gw-auth-req$/);
  },
);

testConDocker('AC-105: el servicio valida el token y recibe la metadata del gateway', async () => {
  const invalida = await fetch(`http://127.0.0.1:${gatewayPort}/api/auth/execute`, {
    method: 'POST',
    headers: { authorization: 'Bearer token-invalido', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'GET_MY_PROFILE', params: {} }),
  });
  assert.equal(invalida.status, 401);
  assert.match(invalida.headers.get('content-type'), /application\/problem\+json/);
  assert.equal((await invalida.json()).code, 'AUTH_TOKEN_INVALID');

  await dormir(250);
  const auth = servicios.find((item) => item.servicio === 'auth-service');
  assert.match(auth.traza(), /gw-auth-req/);
});
