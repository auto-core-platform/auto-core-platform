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

/**
 * Defaults for paths with an id. The work order's checkout bar loads the VAT rates of every order it shows
 * (AUT-4343); specs that are not about VAT get the Austrian ones.
 */
const PATTERN_DEFAULTS: ReadonlyArray<readonly [RegExp, unknown]> = [
  [/^\/api\/workshop\/orders\/[^/]+\/vat-rates$/, { PART: '20.00', LABOR: '20.00', FEE: '20.00' }],
]

function defaultAnswer(path: string): { body: unknown } | undefined {
  if (Object.hasOwn(E2E_SHELL_API_DEFAULTS, path)) return { body: E2E_SHELL_API_DEFAULTS[path] }
  const match = PATTERN_DEFAULTS.find(([pattern]) => pattern.test(path))
  return match ? { body: match[1] } : undefined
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
        const answer = req.method === 'GET' ? defaultAnswer(path) : undefined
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
