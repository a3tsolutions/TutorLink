import { defineConfig } from 'vitest/config'

// Pure-logic tests only (no browser, no React rendering). Test files live next to the code as *.test.ts.
// This file is kept apart from vite.config.ts on purpose, so tests never load the React and Tailwind plugins.
export default defineConfig({
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
