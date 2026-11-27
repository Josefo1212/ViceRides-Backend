import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';

// `nginx -t` corre dentro de Docker: sin daemon se omite solo esa prueba; el
// resto del template y del Compose sí se valida sin Docker.
const dockerDisponible = (() => {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const testConDocker = dockerDisponible ? test : test.skip;

const GATEWAY_ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TEMPLATE = join(GATEWAY_ROOT, 'nginx.conf.template');
const COMPOSE = join(REPO_ROOT, 'docker-compose.yml');
const NGINX_IMAGE = 'nginx:1.29-alpine';
const VARIABLES =
  '${PORT} ${AUTH_UPSTREAM} ${VIAJES_UPSTREAM} ${DELIVERY_UPSTREAM} ${GATEWAY_UPSTREAM_HOST} ${GATEWAY_UPSTREAM_PORT}';

const entorno = {
  ...process.env,
  PORT: '8080',
  AUTH_UPSTREAM: '127.0.0.1:3001',
  VIAJES_UPSTREAM: '127.0.0.1:3002',
  DELIVERY_UPSTREAM: '127.0.0.1:3003',
  GATEWAY_UPSTREAM_HOST: '127.0.0.1',
  GATEWAY_UPSTREAM_PORT: '3000',
  GATEWAY_PORT: '8080',
};

const renderizar = () =>
  execFileSync('envsubst', [VARIABLES], {
    input: readFileSync(TEMPLATE, 'utf8'),
    env: entorno,
    encoding: 'utf8',
  });

test('AC-101/AC-103/AC-104: el template parametriza upstreams y no expone servicios internos', () => {
  const configuracion = renderizar();

  assert.match(configuracion, /listen\s+8080\s*;/);
  assert.match(configuracion, /upstream\s+auth_upstream\s*\{[^}]*127\.0\.0\.1:3001/s);
  assert.match(configuracion, /upstream\s+viajes_upstream\s*\{[^}]*127\.0\.0\.1:3002/s);
  assert.match(configuracion, /upstream\s+delivery_upstream\s*\{[^}]*127\.0\.0\.1:3003/s);
  assert.match(configuracion, /upstream\s+gateway_upstream\s*\{[^}]*127\.0\.0\.1:3000/s);
  assert.match(configuracion, /location\s*=\s*\/api\/auth\/execute/);
  assert.match(configuracion, /location\s*=\s*\/api\/viajes\/execute/);
  assert.match(configuracion, /location\s*=\s*\/api\/delivery\/execute/);
  assert.match(configuracion, /proxy_pass\s+http:\/\/gateway_upstream\/execute/);
  assert.match(configuracion, /proxy_set_header\s+X-Gateway-Service\s+auth/);
  assert.match(configuracion, /proxy_set_header\s+X-Gateway-Service\s+viajes/);
  assert.match(configuracion, /proxy_set_header\s+X-Gateway-Service\s+delivery/);
  assert.match(configuracion, /proxy_set_header\s+Idempotency-Key\s+\$http_idempotency_key/);
  assert.match(configuracion, /location\s+\/api\/auth\//);
  assert.match(configuracion, /location\s+\/api\/viajes\//);
  assert.match(configuracion, /location\s+\/api\/delivery\//);
  assert.match(configuracion, /proxy_pass\s+http:\/\/auth_upstream\//);
  assert.match(configuracion, /proxy_pass\s+http:\/\/viajes_upstream\//);
  assert.match(configuracion, /proxy_pass\s+http:\/\/delivery_upstream\//);
  assert.match(configuracion, /limit_req_zone[^\n]*rate=10r\/m/);
  assert.match(configuracion, /limit_req_zone[^\n]*rate=100r\/m/);
  assert.match(configuracion, /limit_req_status\s+429/);
  assert.match(configuracion, /RATE_LIMITED/);
  assert.match(configuracion, /map\s+\$http_x_request_id\s+\$vr_request_id/);
  assert.match(configuracion, /proxy_set_header\s+X-Request-ID\s+\$vr_request_id/);
  assert.match(configuracion, /proxy_set_header\s+Upgrade\s+\$http_upgrade/);
  assert.match(configuracion, /location\s*=\s*\/healthz/);
  assert.doesNotMatch(configuracion, /proxy_pass[^\n]*(50051|50052|3004)/);
  assert.doesNotMatch(configuracion, /DATABASE_URL|CACHE_ADMIN_TOKEN|JWT_PRIVATE|password/i);
});

test('AC-001/AC-010: el Compose raíz define solo el gateway en red host', () => {
  const texto = readFileSync(COMPOSE, 'utf8');
  assert.match(texto, /nginx:1\.29-alpine/);
  assert.match(texto, /network_mode:\s*host/);
  assert.doesNotMatch(texto, /^\s*build:/m);
  assert.doesNotMatch(texto, /^\s*ports:/m);
  assert.doesNotMatch(texto, /^\s*networks:/m);

  const resultado = JSON.parse(
    execFileSync('docker', ['compose', '-f', COMPOSE, 'config', '--format', 'json'], {
      env: entorno,
      encoding: 'utf8',
    }),
  );
  assert.deepEqual(Object.keys(resultado.services), ['gateway']);
  assert.deepEqual(Object.keys(resultado.networks ?? {}), []);
  const gateway = resultado.services.gateway;
  assert.equal(gateway.image, 'nginx:1.29-alpine');
  assert.equal(gateway.build, undefined);
  assert.equal(gateway.network_mode, 'host');
  assert.equal(gateway.ports, undefined);
  assert.equal(gateway.environment.PORT, '8080');
  assert.equal(gateway.environment.AUTH_UPSTREAM, '127.0.0.1:3001');
  assert.equal(gateway.environment.VIAJES_UPSTREAM, '127.0.0.1:3002');
  assert.equal(gateway.environment.DELIVERY_UPSTREAM, '127.0.0.1:3003');
  assert.equal(gateway.environment.GATEWAY_UPSTREAM_HOST, '127.0.0.1');
  assert.equal(gateway.environment.GATEWAY_UPSTREAM_PORT, '3000');
});

testConDocker('AC-001: la configuración renderizada pasa nginx -t', () => {
  const temporal = mkdtempSync(join(tmpdir(), 'vicerides-gateway-'));
  try {
    const snippet = join(temporal, 'gateway.conf');
    const principal = join(temporal, 'nginx.conf');
    writeFileSync(snippet, renderizar());
    writeFileSync(principal, 'events {}\nhttp { include /etc/nginx/snippets/gateway.conf; }\n');

    const resultado = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        '-v',
        `${principal}:/etc/nginx/nginx.conf:ro`,
        '-v',
        `${snippet}:/etc/nginx/snippets/gateway.conf:ro`,
        NGINX_IMAGE,
        'nginx',
        '-t',
        '-c',
        '/etc/nginx/nginx.conf',
      ],
      { encoding: 'utf8' },
    );
    const salida = [resultado.stdout, resultado.stderr].join('');
    assert.equal(resultado.status, 0, salida);
    assert.match(salida, /syntax is ok/);
    assert.match(salida, /test is successful/);
  } finally {
    rmSync(temporal, { recursive: true, force: true });
  }
});
