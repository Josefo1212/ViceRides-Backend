import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 20000,
    // Las pruebas de integración comparten fixtures en la BD de desarrollo:
    // se ejecutan fichero a fichero para evitar carreras.
    fileParallelism: false,
  },
});
