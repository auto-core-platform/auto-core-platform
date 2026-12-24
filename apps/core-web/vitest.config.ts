import path from 'node:path'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import { flakyReporter } from './scripts/vitest-flaky-reporter.ts'
import viteConfig from './vite.config.ts'

const base = viteConfig({ mode: 'test', command: 'serve' })
const { test: baseTest, ...baseVite } = base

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
      reporters: process.env.CI ? [...configDefaults.reporters, flakyReporter] : configDefaults.reporters,
      projects: [
        {
          extends: true,
          test: {
            name: 'scripts',
            environment: 'node',
            setupFiles: [],
            include: ['scripts/**/*.test.ts'],
            exclude: [...configDefaults.exclude, 'e2e/**', 'e2e-fullstack/**'],
          },
        },
        {
          extends: true,
          test: {
            name: 'web',
            environment: 'jsdom',
            // One flaky test would throw a PR out of the merge queue and rebuild every PR behind it. flakyReporter keeps it visible.
            retry: process.env.CI ? 1 : 0,
            setupFiles: ['./src/test/setup.ts'],
            include: ['src/**/*.{test,spec}.{ts,tsx}'],
            exclude: [...configDefaults.exclude, 'e2e/**', 'e2e-fullstack/**'],
          },
        },
      ],
    },
  }),
)
