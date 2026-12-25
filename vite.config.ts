import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 3000 },
  server: { host: true },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
} as never);
