import path from 'path'
import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import { e2eShellApiDefaultsPlugin } from './vite-plugins/e2e-shell-api-defaults.ts'
import { e2eMarkUnmockedApiPlugin } from './vite-plugins/e2e-mark-unmocked-api.ts'
import { emitServiceWorkerPlugin } from './vite-plugins/emit-service-worker.ts'
import { emitVersionJsonPlugin } from './vite-plugins/emit-version-json.ts'
// Production source maps are uploaded by Cloud Build under the git tag release.
const hasSentryUploadCredentials = Boolean(
  process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT
)

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, '')
  if (mode === 'production' && env.VITE_E2E_TEST_TOKEN?.trim()) {
    throw new Error('VITE_E2E_TEST_TOKEN must not be set for production builds')
  }
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3000'
  const appVersion = env.VITE_APP_VERSION ?? process.env.VITE_APP_VERSION ?? ''

  return {
    plugins: [
      react(),
      tailwindcss(),
      emitVersionJsonPlugin(appVersion),
      emitServiceWorkerPlugin(appVersion, env),
      e2eShellApiDefaultsPlugin(process.env.E2E_SHELL_API_DEFAULTS === 'true'),
      // After the shell defaults: what they answer is not unmocked.
      e2eMarkUnmockedApiPlugin(process.env.E2E_MARK_UNMOCKED_API === 'true'),
      ...(hasSentryUploadCredentials
        ? [
            sentryVitePlugin({
              org: process.env.SENTRY_ORG!,
              project: process.env.SENTRY_PROJECT!,
              authToken: process.env.SENTRY_AUTH_TOKEN!,
              // AUT-2750: maps must not be served publicly; Hosting also ignores **/*.map.
              sourcemaps: { filesToDeleteAfterUpload: ['dist/**/*.map'] },
            }),
          ]
        : []),
    ],
    build: {
      sourcemap: 'hidden',
      chunkSizeWarningLimit: 750,
      manifest: true,
      rolldownOptions: {
        output: {
          codeSplitting: {
            // Libraries of the first load stay in one file. Without this, every new lazy screen can split
            // them into more small startup files, and the startup bundle check fails (AUT-4944).
            groups: [{ name: 'startup-vendor', tags: ['$initial'], test: /[\\/]node_modules[\\/]/ }],
          },
        },
      },
    },
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: './src/test/setup.ts',
      include: ['src/**/*.{test,spec}.{ts,tsx}', 'scripts/**/*.test.ts'],
      exclude: [...configDefaults.exclude, 'e2e/**', 'e2e-fullstack/**'],
      // A CI job owns its runner, so use every core there. Locally Vitest keeps one core free.
      maxWorkers: process.env.CI ? '100%' : undefined,
    },
    server: {
      proxy: {
        '/socket.io': {
          target: apiProxyTarget,
          ws: true,
          rewrite: (socketPath) => socketPath.replace(/^\/socket\.io/, '/api/socket.io'),
        },
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
          ws: true,
        },
      },
    },
  }
})
