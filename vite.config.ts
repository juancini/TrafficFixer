import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    alias: {
      '@sim': new URL('./packages/sim-core', import.meta.url).pathname,
    },
  },
  worker: {
    format: 'es',
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
