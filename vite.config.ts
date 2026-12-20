import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // elkjs is one file of 1.45 MB. It is loaded on its own, from disk, when a map opens.
  build: { chunkSizeWarningLimit: 1500 },
  server: { port: 1420, strictPort: true },
  test: { include: ['src/**/*.test.ts'] },
});
