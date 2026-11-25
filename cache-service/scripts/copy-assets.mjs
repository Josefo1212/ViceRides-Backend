// Copia los assets no-TypeScript (p. ej. `queries.yaml`) de `src/` a `dist/`
// tras el build, preservando la ruta relativa. Sin dependencias externas.
import { cp, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

const SRC = 'src';
const OUT = 'dist';
const ASSETS = /\.ya?ml$/;

const entries = await readdir(SRC, { recursive: true, withFileTypes: true });
const assets = entries.filter((entry) => entry.isFile() && ASSETS.test(entry.name));

await Promise.all(
  assets.map(async (entry) => {
    const from = join(entry.parentPath, entry.name);
    const to = join(OUT, relative(SRC, from));
    await mkdir(dirname(to), { recursive: true });
    await cp(from, to);
  }),
);

console.log(`[build] assets copiados: ${assets.length}`);
