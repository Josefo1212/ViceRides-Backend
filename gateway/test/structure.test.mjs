import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const existe = (ruta) => existsSync(join(REPO_ROOT, ruta));
const leer = (ruta) => readFileSync(join(REPO_ROOT, ruta), 'utf8');

test('AC-101: la enmienda arquitectural está documentada', () => {
  const constitucion = leer('constitucion.md');
  assert.doesNotMatch(constitucion, /El gateway NO traduce protocolos/i);
  assert.match(constitucion, /traductor/i);
  assert.match(constitucion, /gRPC/i);

  const agente = leer('agent.md');
  assert.match(agente, /traductor/i);
  assert.match(agente, /Nginx/i);

  assert.match(leer('bitacora.md'), /001-gateway-http-grpc/);
});

test('AC-102: gateway es un proyecto pnpm independiente con src/', () => {
  const requeridos = [
    'gateway/src',
    'gateway/package.json',
    'gateway/tsconfig.json',
    'gateway/pnpm-lock.yaml',
    'gateway/proto',
    'gateway/test',
  ];
  for (const ruta of requeridos) {
    assert.ok(existe(ruta), `falta ${ruta}`);
  }

  const raiz = JSON.parse(leer('package.json'));
  assert.equal(raiz.workspaces, undefined);
  assert.ok(!Object.keys(raiz.scripts ?? {}).some((script) => script.startsWith('docker:')));
  // El orquestador raíz levanta los cuatro microservicios y el traductor del
  // gateway; se admiten variantes locales en `prefix-colors` sin alterar la
  // estructura del script.
  assert.match(
    raiz.scripts.dev,
    /^node scripts\/check-ports\.mjs && concurrently --kill-others-on-fail --names "cache,auth,viajes,delivery,gateway" --prefix-colors "cyan,magenta,(yellow|red),green,blue" /,
  );
  assert.match(raiz.scripts.dev, /pnpm --dir api-delivery run dev/);
  assert.match(raiz.scripts.dev, /pnpm --dir gateway run dev/);
  assert.equal(raiz.scripts['dev:delivery'], 'pnpm --dir api-delivery run dev');
  assert.equal(raiz.scripts['dev:gateway'], 'pnpm --dir gateway run dev');
  assert.doesNotMatch(raiz.scripts.dev, /docker:/);

  const comprobador = leer('scripts/check-ports.mjs');
  assert.match(comprobador, /directorio: 'api-delivery'/);
  assert.match(comprobador, /PORT: '3003', GRPC_PORT: '50054'/);

  const paquete = JSON.parse(leer('gateway/package.json'));
  assert.equal(paquete.workspaces, undefined);
  assert.ok(paquete.scripts?.dev ?? paquete.scripts?.start);
});

test('AC-111: los protos declaran Execute y el envelope de error', () => {
  const contratos = [
    'auth-service/proto/auth.proto',
    'api-viajes/proto/viajes.proto',
    'api-delivery/proto/delivery.proto',
  ];
  for (const ruta of contratos) {
    const proto = leer(ruta);
    assert.match(proto, /rpc\s+Execute\s*\(/);
    assert.match(proto, /message\s+ExecuteRequest/);
    assert.match(proto, /message\s+ExecuteResponse/);
    assert.match(proto, /string\s+action\s*=\s*1/);
    assert.match(proto, /bool\s+ok\s*=\s*1/);
    assert.match(proto, /google\.protobuf\.Struct\s+data\s*=\s*2/);
    assert.match(proto, /int32\s+status\s*=\s*3/);
    assert.match(proto, /string\s+code\s*=\s*4/);
    assert.match(proto, /string\s+detail\s*=\s*5/);
    assert.match(proto, /string\s+instance\s*=\s*6/);
  }
});

test('AC-113: Compose mínimo, sin Dockerfiles ni scripts docker:*', () => {
  const compose = leer('docker-compose.yml');
  assert.match(compose, /GATEWAY_UPSTREAM_HOST/);
  assert.match(compose, /GATEWAY_UPSTREAM_PORT/);

  assert.deepEqual(globSync('**/Dockerfile*', { cwd: REPO_ROOT }), []);
  assert.ok(
    !Object.keys(JSON.parse(leer('package.json')).scripts ?? {}).some((s) =>
      s.startsWith('docker:'),
    ),
  );
  assert.doesNotMatch(compose, /cloudflare|certbot|letsencrypt/i);
});

test('AC-102: cada proyecto declara su puerto en su propio .env.example', () => {
  const ejemplos = [
    ['gateway/.env.example', '3000'],
    ['auth-service/.env.example', '3001'],
    ['api-viajes/.env.example', '3002'],
    ['cache-service/.env.example', '3004'],
  ];
  const puertos = ejemplos.map(([archivo, esperado]) => {
    assert.equal(leer(archivo).match(/^PORT=(\d+)$/m)?.[1], esperado, archivo);
    return esperado;
  });
  assert.equal(new Set(puertos).size, puertos.length);
  assert.equal(leer('gateway/.env.example').match(/^HOST=(.+)$/m)?.[1], '127.0.0.1');
});
