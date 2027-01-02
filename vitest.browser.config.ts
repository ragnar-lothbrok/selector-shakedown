import { defineConfig } from 'vitest/config';

/** Tests of the built web page in real Chrome. Run with npm run test:browser. */
export default defineConfig({
  test: {
    include: ['test/browser/*.browser.ts'],
    // Building the page and starting Chrome take a few seconds, more on a busy machine.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
