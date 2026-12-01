import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.integration.test.ts'],
    testTimeout: 60_000,
    // Seeding and BullMQ/Redis handshakes happen in beforeAll.
    hookTimeout: 60_000,
  },
});
