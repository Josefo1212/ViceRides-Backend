import { spawn, execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as dormir } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const GATEWAY_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(GATEWAY_ROOT, 'scripts', 'run-local.sh');

const falsoNginx = [
  '#!/bin/sh',
  'case "$1" in',
  '  -t)',
  '    while [ $# -gt 0 ]; do',
  '      if [ "$1" = "-c" ]; then cp "$2" "$CAPTURE.principal"; fi',
  '      shift',
  '    done',
  '    cp "$VR_SNIPPET" "$CAPTURE"',
  '    echo "nginx: configuration file syntax is ok"',
  '    echo "nginx: configuration file test is successful"',
  '    exit 0',
  '    ;;',
  '  -g)',
  '    echo "START $*" >> "$LOG"',
  '    trap \'echo QUIT >> "$LOG"; exit 0\' QUIT TERM',
  '    while :; do sleep 1; done',
  '    ;;',
  'esac',
  'exit 1',
].join('\n');

const falsoTraductor = [
  '#!/bin/sh',
  'echo "START_TRANSLATOR HOST=$HOST PORT=$PORT" >> "$LOG"',
  'trap \'echo STOP_TRANSLATOR >> "$LOG"; exit 0\' TERM QUIT INT',
  'while :; do sleep 1; done',
].join('\n');

test('AC-110: el script local es sintácticamente válido', () => {
  execFileSync('bash', ['-n', SCRIPT]);
});

test('AC-110: renderiza, valida y apaga Nginx y el traductor con SIGTERM', async () => {
  const temporal = mkdtempSync(join(tmpdir(), 'vicerides-run-local-'));
  const bin = join(temporal, 'bin');
  const log = join(temporal, 'nginx.log');
  const captura = join(temporal, 'nginx.conf');
  mkdirSync(bin);
  for (const [nombre, contenido] of [
    ['nginx', falsoNginx],
    ['node', falsoTraductor],
  ]) {
    const archivo = join(bin, nombre);
    writeFileSync(archivo, contenido, { mode: 0o755 });
    chmodSync(archivo, 0o755);
  }

  const proceso = spawn('bash', [SCRIPT], {
    cwd: GATEWAY_ROOT,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      PORT: '18090',
      AUTH_UPSTREAM: '127.0.0.1:39101',
      VIAJES_UPSTREAM: '127.0.0.1:39102',
      DELIVERY_UPSTREAM: '127.0.0.1:39104',
      GATEWAY_UPSTREAM_HOST: '127.0.0.1',
      GATEWAY_UPSTREAM_PORT: '39103',
      AUTH_GRPC_ADDRESS: '127.0.0.1:39111',
      VIAJES_GRPC_ADDRESS: '127.0.0.1:39112',
      DELIVERY_GRPC_ADDRESS: '127.0.0.1:39114',
      GRPC_TIMEOUT_MS: '5000',
      LOG: log,
      CAPTURE: captura,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let traza = '';
  proceso.stdout.on('data', (trozo) => (traza += trozo.toString()));
  proceso.stderr.on('data', (trozo) => (traza += trozo.toString()));

  try {
    const limite = Date.now() + 8_000;
    while (Date.now() < limite) {
      const contenido = existsSync(log) ? readFileSync(log, 'utf8') : '';
      if (contenido.includes('START') && contenido.includes('START_TRANSLATOR')) break;
      await dormir(100);
    }
    const iniciado = existsSync(log) ? readFileSync(log, 'utf8') : '';
    assert.match(iniciado, /START/);
    assert.match(iniciado, /START_TRANSLATOR HOST=127\.0\.0\.1 PORT=39103/);

    const configuracion = readFileSync(captura, 'utf8');
    assert.match(configuracion, /listen 18090;/);
    assert.match(configuracion, /server 127\.0\.0\.1:39101;/);
    assert.match(configuracion, /server 127\.0\.0\.1:39102;/);
    assert.match(configuracion, /server 127\.0\.0\.1:39104;/);
    assert.match(configuracion, /server 127\.0\.0\.1:39103;/);

    proceso.kill('SIGTERM');
    const codigo = await new Promise((resolver) => proceso.once('exit', resolver));
    assert.ok(codigo === 0 || codigo === null || codigo === 143, `código ${codigo}: ${traza}`);
    await dormir(500);
    const final = readFileSync(log, 'utf8');
    assert.match(final, /QUIT|TERM/);
    assert.match(final, /STOP_TRANSLATOR/);
  } finally {
    if (proceso.pid !== undefined) {
      try {
        process.kill(-proceso.pid, 'SIGKILL');
      } catch {
        // El grupo ya terminó.
      }
      if (proceso.exitCode === null && proceso.signalCode === null) {
        await new Promise((resolver) => proceso.once('exit', resolver));
      }
    }
    rmSync(temporal, { recursive: true, force: true });
  }
});
