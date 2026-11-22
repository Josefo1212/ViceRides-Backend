import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('AC-001/AC-009: el script local es sintácticamente válido', () => {
  execFileSync('bash', ['-n', SCRIPT]);
});

test('AC-001/AC-009: renderiza, valida y apaga con SIGTERM', async () => {
  const temporal = mkdtempSync(join(tmpdir(), 'vicerides-run-local-'));
  const bin = join(temporal, 'bin');
  const log = join(temporal, 'nginx.log');
  const captura = join(temporal, 'nginx.conf');
  mkdirSync(bin);
  const falso = join(bin, 'nginx');
  writeFileSync(falso, falsoNginx, { mode: 0o755 });
  chmodSync(falso, 0o755);

  const proceso = spawn('bash', [SCRIPT], {
    cwd: GATEWAY_ROOT,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      PORT: '18090',
      AUTH_UPSTREAM: '127.0.0.1:39101',
      VIAJES_UPSTREAM: '127.0.0.1:39102',
      LOG: log,
      CAPTURE: captura,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let traza = '';
  proceso.stdout.on('data', (trozo) => (traza += trozo.toString()));
  proceso.stderr.on('data', (trozo) => (traza += trozo.toString()));

  try {
    const limite = Date.now() + 8_000;
    while (Date.now() < limite) {
      if (existsSync(log) && readFileSync(log, 'utf8').includes('START')) break;
      await dormir(100);
    }
    assert.match(readFileSync(log, 'utf8'), /START/);

    const configuracion = readFileSync(captura, 'utf8');
    assert.match(configuracion, /listen 18090;/);
    assert.match(configuracion, /server 127\.0\.0\.1:39101;/);
    assert.match(configuracion, /server 127\.0\.0\.1:39102;/);

    proceso.kill('SIGTERM');
    const codigo = await new Promise((resolver) => proceso.once('exit', resolver));
    assert.ok(codigo === 0 || codigo === null || codigo === 143, `código ${codigo}: ${traza}`);
    await dormir(500);
    assert.match(readFileSync(log, 'utf8'), /QUIT|TERM/);
  } finally {
    if (proceso.exitCode === null) proceso.kill('SIGKILL');
    rmSync(temporal, { recursive: true, force: true });
  }
});
