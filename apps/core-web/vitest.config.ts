import path from 'node:path'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import { flakyReporter } from './scripts/vitest-flaky-reporter.ts'
import { FORKS_FILES, SRC_TEST_FILES } from './scripts/vitest-forks-files.ts'
import viteConfig from './vite.config.ts'

const base = viteConfig({ mode: 'test', command: 'serve' })
const { test: baseTest, ...baseVite } = base
const exclude = [...configDefaults.exclude, 'e2e/**', 'e2e-fullstack/**']
const webTest = {
  environment: 'jsdom',
  // One flaky test would throw a PR out of the merge queue and rebuild every PR behind it. flakyReporter keeps it visible.
  retry: process.env.CI ? 1 : 0,
  setupFiles: ['./src/test/setup.ts'],
}

export default mergeConfig(
  baseVite,
  defineConfig({
    resolve: {
      alias: [
        { find: '@', replacement: path.resolve(import.meta.dirname, './src') },
      ],
    },
    test: {
      maxWorkers: baseTest?.maxWorkers,
      // For project 'web'. Vitest reads it only here and ignores it in a project. The default lets 4 workers fill the whole runner.
      vmMemoryLimit: '1800MB',
      reporters: process.env.CI ? [...configDefaults.reporters, flakyReporter] : configDefaults.reporters,
      projects: [
        {
          extends: true,
          test: {
            name: 'scripts',
            environment: 'node',
            setupFiles: [],
            include: ['scripts/**/*.test.ts'],
            exclude,
          },
        },
        {
          extends: true,
          test: {
            ...webTest,
            name: 'web',
            // Loads jsdom once per worker. Every file has its own window, but process.env and process listeners are shared: reset them.
            pool: 'vmForks',
            include: [SRC_TEST_FILES],
            exclude: [...exclude, ...FORKS_FILES],
          },
        },
        {
          extends: true,
          test: {
            ...webTest,
            name: 'web-forks',
            pool: 'forks',
            include: FORKS_FILES,
            exclude,
          },
        },
      ],
    },
  }),
)
