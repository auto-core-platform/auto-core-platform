import type { Connect, Plugin } from 'vite'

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
  '/api/dashboard-widgets/hidden-cards': { hidden: [] },
  '/api/agent-supervision/summary': { count: 0, expires_today_count: 0 },
  // AUT-2981: the payment hint loads with every customer hit list of the intake: nobody is overdue.
  '/api/finance/legacy-open-items/overdue-flags': { customers: [] },
  '/api/hr/leave/pending': [],
  // AUT-2952: the credit note list asks for open requests on every visit.
  '/api/credit-note-requests': { data: [], total: 0 },
  // AUT-3022: correction requests load with the time clock (punch sheet, queue head, /hr/clock).
  '/api/hr/attendance-requests': [],
  '/api/hr/me/attendance': [],
  '/api/hr/me/attendance-requests': [],
  '/api/finance/dashboard-revenue': { siteCount: 1, current: NO_REVENUE, previous: NO_REVENUE },
  '/api/finance/receivables/summary': {
    referenceDate: '2026-01-01', totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0,
    nonEurInvoiceCount: 0, totalCustomerCredit: '0.00', creditInvoiceCount: 0, buckets: [],
  },
  // The customer dialog asks for duplicates before every create with a phone number or UID (AUT-2822).
  '/api/customers/duplicate-check': { data: [] },
  '/api/me/sites': [],
  // AUT-2866: cards and lists that are not per site ask how many sites the tenant has.
  '/api/sites': [],
  '/api/parts-requisitions/shortages': { data: [], meta: { total: 0, page: 1, pageSize: 1, pageCount: 1 } },
  '/api/saved-views': { data: [] },
}

/** The photo gallery of a stock vehicle loads on the stock detail and the vehicle file: its path carries the id. */
const VEHICLE_PHOTOS_PATH = /^\/api\/vehicle-stock\/[^/]+\/photos$/

/** The reversal status loads on every issued credit note: its path carries the id. */
const CREDIT_NOTE_REVERSAL_PATH = /^\/api\/credit-notes\/[^/]+\/reversal$/

/** The checkout bar of a work order loads the VAT rates of the order (AUT-4343); specs about VAT mock their own. */
const VAT_RATES_PATH = /^\/api\/workshop\/orders\/[^/]+\/vat-rates$/

/** The same hint for one picked customer (order dialog, planner, sales order). */
const OVERDUE_FLAG_PATH = /^\/api\/finance\/legacy-open-items\/customers\/[^/]+\/overdue-flag$/

/** Every customer page loads its advertising block (AUT-4333). */
const ADVERTISING_BLOCK_PATH = /^\/api\/customers\/[^/]+\/advertising-block$/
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

/** The order page asks for the invoice surcharge (AUT-4048). */
const BILLING_PREVIEW_PATH = /^\/api\/workshop\/orders\/[^/]+\/billing-preview$/

function defaultAnswer(path: string): { body: unknown } | null {
  if (VEHICLE_PHOTOS_PATH.test(path)) return { body: [] }
  if (VAT_RATES_PATH.test(path)) return { body: { PART: '20.00', LABOR: '20.00', FEE: '20.00' } }
  if (ADVERTISING_BLOCK_PATH.test(path)) return { body: { mail_stop: NO_BLOCK, privacy_objection: NO_BLOCK } }
  if (CREDIT_NOTE_REVERSAL_PATH.test(path)) {
    return { body: { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false } }
  }
  if (OVERDUE_FLAG_PATH.test(path)) return { body: { customer_id: '', has_overdue: false, as_of: null } }
  if (BILLING_PREVIEW_PATH.test(path)) return { body: { shop_supplies: null } }
  return Object.hasOwn(E2E_SHELL_API_DEFAULTS, path) ? { body: E2E_SHELL_API_DEFAULTS[path] } : null
}

/** True for a request that the web servers of the UI tests answer with a default, so a spec needs no mock for it. */
export function isShellApiDefault(method: string, path: string): boolean {
  return method === 'GET' && defaultAnswer(path) !== null
}

/** Serves {@link E2E_SHELL_API_DEFAULTS} from the dev and the preview server. Only playwright.config.ts enables it. */
export function e2eShellApiDefaultsPlugin(enabled: boolean): Plugin {
  const serveDefaults: Connect.NextHandleFunction = (req, res, next) => {
    const path = (req.url ?? '').split('?')[0]
    const answer = req.method === 'GET' ? defaultAnswer(path) : null
    if (!answer) {
      next()
      return
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(answer.body))
  }
  return {
    name: 'e2e-shell-api-defaults',
    // Both registered in the hook body, so they run before the /api proxy.
    configureServer(server) {
      if (enabled) server.middlewares.use(serveDefaults)
    },
    configurePreviewServer(server) {
      if (enabled) server.middlewares.use(serveDefaults)
    },
  }
}
