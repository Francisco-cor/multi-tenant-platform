import { defineConfig } from 'vitest/config';

// Web integration suite. It is opt-in: the root `pnpm test:integration` fan-out
// must not require PostgreSQL/Redis/S3 just because the web workspace has no
// integration tests yet. With RUN_WEB_INTEGRATION unset the include list is
// empty, so Vitest finds nothing and exits 0 instead of loading a config file
// that does not exist.
const enabled = process.env.RUN_WEB_INTEGRATION === '1';

export default defineConfig({
  test: {
    include: enabled ? ['lib/**/*.integration.test.ts'] : [],
    passWithNoTests: true,
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
