import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['harness/episode/Episode.performance.ts'],
    testTimeout: 900_000,
    disableConsoleIntercept: true,
  },
})
