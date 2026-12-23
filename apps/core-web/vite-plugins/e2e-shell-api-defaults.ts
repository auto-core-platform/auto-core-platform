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

const NO_BLOCK = {
  active: false,
  origin: null,
  set_at: null,
  set_by_name: null,
  removed_at: null,
  removed_by_name: null,
  removal_reason: null,
  consent_event_id: null,
}

/** The same for endpoints with an id in the path that every customer page loads. */
const E2E_PAGE_API_DEFAULTS: ReadonlyArray<[RegExp, unknown]> = [
  [/^\/api\/customers\/[^/]+\/advertising-block$/, { mail_stop: NO_BLOCK, privacy_objection: NO_BLOCK }],
]

function defaultFor(path: string): { body: unknown } | null {
  if (Object.hasOwn(E2E_SHELL_API_DEFAULTS, path)) return { body: E2E_SHELL_API_DEFAULTS[path] }
  const match = E2E_PAGE_API_DEFAULTS.find(([pattern]) => pattern.test(path))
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
        const fallback = req.method === 'GET' ? defaultFor(path) : null
        if (!fallback) {
          next()
          return
        }
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(fallback.body))
      })
    },
  }
}
