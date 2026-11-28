import { defineConfig } from 'vitest/config'

// `npm test` runs tests/; `npm run bench` runs the benchmarks of bench/, one file at a time
// so that they do not slow each other down.
export default defineConfig({
  test: process.env.LUCARNE_BENCH
    ? { include: ['bench/**/*.scale.ts'], fileParallelism: false, silent: false, reporters: ['default'] }
    : { include: ['tests/**/*.test.{ts,mjs}'] },
})
