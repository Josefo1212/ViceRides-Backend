import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as dormir } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GATEWAY_ROOT = join(REPO_ROOT, 'gateway');
const requireFrom = createRequire(join(GATEWAY_ROOT, 'package.json'));
const grpc = requireFrom('@grpc/grpc-js');
const protoLoader = requireFrom('@grpc/proto-loader');

const puertoLibre = () =>
  new Promise((resolver, rechazar) => {
    const servidor = createServer();
    servidor.once('error', rechazar);
    servidor.listen(0, '127.0.0.1', () => {
      const { port } = servidor.address();
      servidor.close(() => resolver(port));
    });
  });

const esperar = async (url, timeoutMs = 15_000) => {
  const limite = Date.now() + timeoutMs;
  let ultimo;
  while (Date.now() < limite) {
    try {
      const respuesta = await fetch(url);
      if (respuesta.ok) return;
      ultimo = new Error(`HTTP ${respuesta.status} en ${url}`);
    } catch (error) {
      ultimo = error;
    }
    await dormir(100);
  }
  throw ultimo ?? new Error(`timeout esperando ${url}`);
};

let traductor;
let servidorGrpc;
let puertoTraductor;
let metadataVista;
let fallarComoForbidden = false;

before(async () => {
  execFileSync('pnpm', ['--dir', GATEWAY_ROOT, 'run', 'build'], { encoding: 'utf8' });

  const definicion = protoLoader.loadSync(join(GATEWAY_ROOT, 'proto/delivery.proto'), {
    keepCase: true,
    longs: Number,
    enums: Number,
    defaults: true,
    oneofs: true,
  });
  const cargado = grpc.loadPackageDefinition(definicion);
  const servicio = cargado.vicerides.delivery.v1.DeliveryService;

  servidorGrpc = new grpc.Server();
  servidorGrpc.addService(servicio.service, {
    Execute(call, callback) {
      metadataVista = call.metadata;
      if (fallarComoForbidden) {
        callback({
          name: 'ExecuteError',
          message: 'FORBIDDEN',
          code: grpc.status.PERMISSION_DENIED,
          details: JSON.stringify({
            type: 'about:blank',
            status: 403,
            code: 'FORBIDDEN',
            detail: 'Sin permiso',
            instance: 'desde-delivery',
          }),
          metadata: new grpc.Metadata(),
        });
        return;
      }
      callback(null, {
        ok: true,
        data: {
          fields: {
            action: { stringValue: call.request.action },
            total: { stringValue: '12.50' },
            parametro: { stringValue: call.request.params.fields?.parametro?.stringValue ?? '' },
          },
        },
        status: 0,
        code: '',
        detail: '',
        instance: 'desde-delivery',
      });
    },
  });
  const puertoGrpc = await new Promise((resolver, rechazar) => {
    servidorGrpc.bindAsync(`127.0.0.1:0`, grpc.ServerCredentials.createInsecure(), (error, port) =>
      error ? rechazar(error) : resolver(port),
    );
  });
  puertoTraductor = await puertoLibre();

  traductor = spawn(process.execPath, ['dist/index.js'], {
    cwd: GATEWAY_ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(puertoTraductor),
      AUTH_GRPC_ADDRESS: `127.0.0.1:${await puertoLibre()}`,
      VIAJES_GRPC_ADDRESS: `127.0.0.1:${await puertoLibre()}`,
      DELIVERY_GRPC_ADDRESS: `127.0.0.1:${puertoGrpc}`,
      GRPC_TIMEOUT_MS: '5000',
      LOG_LEVEL: 'silent',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await esperar(`http://127.0.0.1:${puertoTraductor}/healthz`);
});

after(async () => {
  if (traductor !== undefined && traductor.exitCode === null) {
    traductor.kill('SIGTERM');
    await new Promise((resolver) => traductor.once('exit', resolver));
  }
  if (servidorGrpc !== undefined) {
    await new Promise((resolver) => servidorGrpc.tryShutdown(resolver));
  }
});

test('AC-114: /execute traduce delivery a gRPC y conserva metadata y decimales como texto', async () => {
  const respuesta = await fetch(`http://127.0.0.1:${puertoTraductor}/execute`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-gateway-service': 'delivery',
      'x-request-id': 'gw-delivery-req.1',
      authorization: 'Bearer probe-token',
      'idempotency-key': 'clave-de-prueba',
    },
    body: JSON.stringify({
      action: 'GET_DELIVERY_CONTEXT',
      params: { parametro: 'valor' },
    }),
  });

  assert.equal(respuesta.status, 200, await respuesta.clone().text());
  assert.equal(respuesta.headers.get('x-request-id'), 'gw-delivery-req.1');
  assert.deepEqual(await respuesta.json(), {
    ok: true,
    data: { action: 'GET_DELIVERY_CONTEXT', total: '12.50', parametro: 'valor' },
  });
  assert.equal(metadataVista.get('authorization')[0], 'Bearer probe-token');
  assert.equal(metadataVista.get('x-request-id')[0], 'gw-delivery-req.1');
  assert.equal(metadataVista.get('idempotency-key')[0], 'clave-de-prueba');
});

test('AC-114: el problem+json del servicio delivery se propaga al HTTP', async () => {
  fallarComoForbidden = true;
  try {
    const respuesta = await fetch(`http://127.0.0.1:${puertoTraductor}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gateway-service': 'delivery' },
      body: JSON.stringify({ action: 'GET_DELIVERY_CONTEXT', params: {} }),
    });
    assert.equal(respuesta.status, 403);
    assert.match(respuesta.headers.get('content-type'), /application\/problem\+json/);
    const cuerpo = await respuesta.json();
    assert.equal(cuerpo.code, 'FORBIDDEN');
    assert.equal(cuerpo.detail, 'Sin permiso');
  } finally {
    fallarComoForbidden = false;
  }
});

test('AC-114: un destino desconocido sigue rechazándose con 400', async () => {
  const respuesta = await fetch(`http://127.0.0.1:${puertoTraductor}/execute`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-gateway-service': 'cache' },
    body: JSON.stringify({ action: 'GET_DELIVERY_CONTEXT', params: {} }),
  });
  assert.equal(respuesta.status, 400);
  assert.equal((await respuesta.json()).code, 'BAD_REQUEST');
});
