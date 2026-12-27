import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The tests are pure computation with no waiting. On a machine that is busy
    // with other work they only run slower, so the 5 second default turned load
    // into failures. This limit is here to catch a hang, nothing else.
    testTimeout: 60_000,
  },
});
