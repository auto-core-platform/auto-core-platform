import type { Page, Route } from '@playwright/test'
import { createMockCustomer, createMockListResponse } from './mock-factories'
import { mockPartPrices } from './mock-part-prices'
import { mockScopeContextHandshake } from './scope-context-handshake'

const lastSegment = (route: Route) => new URL(route.request().url()).pathname.split('/').at(-1)!

/** What the sales order pages ask besides the order itself, each with a plain answer by path. */
const ANSWERS: Array<[RegExp, (route: Route) => unknown]> = [
  [/\/api\/inventory\/stock-at-site$/, () => []],
  // The palette reads the bays, the start page of a mechanic its queue.
  [/\/api\/workshop\/resources$/, () => []],
  [/\/api\/mechanic\/queue$/, () => ({ data: [] })],
  // The order offers the vehicles of its customer.
  [/\/api\/customers\/[^/]+$/, (route) => ({ ...createMockCustomer({ id: lastSegment(route) }), vehicles: [] })],
  [/\/api\/labor\/price-groups$/, () => ({ data: [] })],
  [/\/api\/parts-price-groups$/, () => []],
  // The invoice that an order leads to.
  [
    /\/api\/sales\/invoices\/[^/]+$/,
    (route) => ({
      id: lastSegment(route), status: 'DRAFT', invoice_number: null, date: '2026-01-15', due_date: '2026-01-29', customer: createMockCustomer(),
      total_net: '0.00', total_tax: '0.00', total_gross: '0.00', paid_amount: '0.00', outstanding_amount: '0.00', credited_amount: '0.00', items: [],
    }),
  ],
  [/\/api\/sales\/invoices$/, () => createMockListResponse([])],
  [/\/api\/sales\/invoices\/capped-count$/, () => ({ count: 0, isCapped: false })],
  [/\/api\/sales\/invoices\/billable-orders$/, () => ({ sales_orders: [], workshop_orders: [], sales_total: 0, workshop_total: 0 })],
  [/\/api\/invoices\/[^/]+\/credit-notes$/, () => ({ creditNotes: [] })],
  [/\/api\/invoices\/[^/]+\/settlement$/, () => ({ invoiceStatus: 'FINALIZED', rksvMode: 'OFF', payment: null })],
]

/** Call it first: every mock that a test adds later wins, also a deliberate error. */
export async function mockSalesOrderSurroundings(page: Page) {
  await mockScopeContextHandshake(page)
  await mockPartPrices(page)
  for (const [path, answer] of ANSWERS) {
    await page.route(
      (url) => path.test(url.pathname),
      (route) => (route.request().method() === 'GET' ? route.fulfill({ json: answer(route) }) : route.fallback()),
    )
  }
}
