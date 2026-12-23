import type { Plugin } from 'vite'

const NO_REVENUE = { from: '2026-01-01', to: '2026-01-01', total: '0.00', labor: '0.00', parts: '0.00', vehicles: '0.00', other: '0.00' }

/**
 * GET endpoints that the app shell (sidebar, header) or the dashboard's fixed cards load, with their empty answer.
 *
 * UI specs have no backend: an unmocked call ends as 502 and fails every spec that asserts "no console or network
 * errors", also specs of unrelated pages. Pull requests run only part of the UI suite, so that shows up first in the
 * merge queue. When the shell gets a new background request, add it here instead of mocking it in each spec.
 * A `page.route` mock in a spec still wins, because the browser answers it before the request reaches this server.
 */
export const E2E_SHELL_API_DEFAULTS: Readonly<Record<string, unknown>> = {
  '/api/agent-supervision/summary': { count: 0, expires_today_count: 0 },
  '/api/hr/leave/pending': [],
  '/api/finance/dashboard-revenue': { siteCount: 1, current: NO_REVENUE, previous: NO_REVENUE },
  '/api/finance/receivables/summary': {
    referenceDate: '2026-01-01', totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0,
    nonEurInvoiceCount: 0, totalCustomerCredit: '0.00', creditInvoiceCount: 0, buckets: [],
  },
  '/api/parts-requisitions/shortages': { data: [], meta: { total: 0, page: 1, pageSize: 1, pageCount: 1 } },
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
        if (req.method !== 'GET' || !Object.hasOwn(E2E_SHELL_API_DEFAULTS, path)) {
          next()
          return
        }
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(E2E_SHELL_API_DEFAULTS[path]))
      })
    },
  }
}
