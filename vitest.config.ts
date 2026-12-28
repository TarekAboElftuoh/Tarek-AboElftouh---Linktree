import { defineConfig } from 'vitest/config';

// Takes priority over vite.config.ts, so tests never load the PWA plugin.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/api/**/*.test.ts'],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true
  }
});
