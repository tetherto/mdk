import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Kept apart from vite.config.ts, whose plugins import the built MDK packages:
// the specs test plain logic and must run without them.
//
// Some of that plain logic now comes from MDK — the app page paths. It is read
// as source so the rule above still holds: these specs run in a checkout that
// has not built the packages, and in the examples CI matrix, which installs
// them without building.
//
// Only the one import-free module, never the package barrel: the barrel pulls
// in the whole package (the auth store, and so zustand), which is not installed
// in that matrix. `app-page-paths` exists precisely because it depends on
// nothing.
//
// A dashboard scaffolded out of this template resolves the same subpath from
// npm, where there is no `src/` to point at, so the alias does not apply.
const here = dirname(fileURLToPath(import.meta.url))

const PAGE_PATHS_SUBPATH = '@tetherto/mdk-ui-foundation/app-page-paths'
const pagePathsSource = resolve(
  here,
  'node_modules/@tetherto/mdk-ui-foundation/src/apps/page-paths.ts',
)

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'vite/**/*.test.ts'],
    alias: existsSync(pagePathsSource) ? { [PAGE_PATHS_SUBPATH]: pagePathsSource } : {},
  },
})
