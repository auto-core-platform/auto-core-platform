import path from 'node:path'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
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
            setupFiles: ['./src/test/setup.ts'],
            include: ['src/**/*.{test,spec}.{ts,tsx}'],
            exclude: [...configDefaults.exclude, 'e2e/**', 'e2e-fullstack/**'],
          },
        },
      ],
    },
  }),
)
