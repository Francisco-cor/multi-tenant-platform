import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.integration.test.ts'],
    testTimeout: 30_000,
    // Suites seed tenants and apply fixtures in beforeAll; on a loaded runner or
    // a shared database the 10s default hook budget is not enough.
    hookTimeout: 60_000,
  },
});
