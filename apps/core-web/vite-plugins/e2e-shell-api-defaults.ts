import type { Plugin } from 'vite'

/**
 * GET endpoints that the app shell (sidebar, header) loads on every page, with their empty answer.
 *
 * UI specs have no backend: an unmocked call ends as 502 and fails every spec that asserts "no console or network
 * errors", also specs of unrelated pages. Pull requests run only part of the UI suite, so that shows up first in the
 * merge queue. When the shell gets a new background request, add it here instead of mocking it in each spec.
 * A `page.route` mock in a spec still wins, because the browser answers it before the request reaches this server.
 */
export const E2E_SHELL_API_DEFAULTS: Readonly<Record<string, unknown>> = {
  '/api/hr/leave/pending': [],
}

/** The same for calls with an id in the path, made by a page that many unrelated specs open. */
const E2E_PATH_DEFAULTS: ReadonlyArray<readonly [RegExp, unknown]> = [
  // AUT-4048: the order page asks for the invoice surcharge.
  [/^\/api\/workshop\/orders\/[^/]+\/billing-preview$/, { shop_supplies: null }],
]

function defaultAnswer(path: string): { body: unknown } | null {
  if (Object.hasOwn(E2E_SHELL_API_DEFAULTS, path)) return { body: E2E_SHELL_API_DEFAULTS[path] }
  const match = E2E_PATH_DEFAULTS.find(([pattern]) => pattern.test(path))
  return match ? { body: match[1] } : null
}

/** Serves {@link E2E_SHELL_API_DEFAULTS} from `vite preview`. Only playwright.config.ts enables it. */
export function e2eShellApiDefaultsPlugin(enabled: boolean): Plugin {
  return {
    name: 'e2e-shell-api-defaults',
    configurePreviewServer(server) {
      if (!enabled) return
      // Registered in the hook body, so it runs before the /api proxy.
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0]
        const answer = req.method === 'GET' ? defaultAnswer(path) : null
        if (!answer) {
          next()
          return
        }
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(answer.body))
      })
    },
  }
}
