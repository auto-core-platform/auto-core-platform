import type { Page, Route } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './mock-factories'

export async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

/**
 * The autosign reads of the KVA card (AUT-2735) for every estimate version: no request yet and no autosign connection,
 * so specs that are not about the signature get the card without 502s. Specs about it register their own routes later,
 * which take precedence.
 */
export async function mockEstimateSignatureReads(page: Page) {
  const reply = (body: unknown) => (route: Route) =>
    route.request().method() === 'GET' ? route.fulfill({ status: 200, json: body }) : route.fallback()
  await page.route(/\/api\/workshop\/estimates\/[^/?]+\/signature-requests(\?.*)?$/, reply([]))
  await page.route(
    /\/api\/workshop\/estimates\/[^/?]+\/signature-options(\?.*)?$/,
    reply({ connection: 'NONE', tablets: [], tabletsUnavailable: false, defaultClientId: null, customerHasEmail: true }),
  )
}

/** Mocks everything the workshop order detail page loads, so it renders fully without a backend. */
export async function mockWorkshopOrderPage(page: Page, id: string, orderNumber: string) {
  const order = {
    ...createMockWorkshopOrder({
      id,
      order_number: orderNumber,
      status: 'COMPLETED',
      customer: createMockCustomer({ id: 'cust-orderer', first_name: 'Max', last_name: 'Muster' }),
    }),
    customer_id: 'cust-orderer',
  }
  await mockJson(page, `/api/workshop/orders/${id}`, order)
  await mockJson(page, `/api/workshop/orders/${id}/estimates`, { data: [] })
  await mockEstimateSignatureReads(page)
  await mockJson(page, `/api/workshop/orders/${id}/communications`, { data: [] })
  await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/inventory', { data: [] })
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
  // The side panels load after the heading: unmocked, they answer 502 while the test is already checking for errors.
  for (const path of [
    '/api/finance/settings',
    '/api/settings/catalog-providers',
    '/api/workshop-orders/inspection-device-sources',
    `/api/workshop-orders/${id}/measurements`,
    `/api/workshop-orders/${id}/tyre-measurements`,
    `/api/workshop-orders/${id}/tyre-measurements/media`,
    `/api/workshop/orders/${id}/mechanic-findings`,
    `/api/workshop/orders/${id}/warranty-claims`,
    `/api/vehicles/${order.vehicle.id}/inspection-records`,
    `/api/vehicles/${order.vehicle.id}/notices`,
  ]) {
    await mockJson(page, path, { data: [] })
  }
  await mockJson(page, `/api/workshop/orders/${id}/check-in`, null)
  await mockJson(page, `/api/vehicles/${order.vehicle.id}`, order.vehicle)
}

export interface WorkshopOrderDetailMockOptions {
  id: string
  orderNumber: string
  status: string
  tasks: unknown[]
  /** Check-in body; `null` while the check-in is open. */
  checkIn?: unknown
  estimates?: unknown[]
  /** Answer of `POST /orders/:id/cancel`; by default the order becomes CANCELLED. */
  cancel?: { status: number; body: unknown }
}

/** The work order detail page with its side requests stubbed; the order, its check-in and its estimates are configurable. */
export async function mockWorkshopOrderDetail(page: Page, options: WorkshopOrderDetailMockOptions) {
  const { id, orderNumber, status, tasks } = options
  const empty = { data: [] }
  const stubs: Array<[string | RegExp, unknown]> = [
    ['/api/me/sites', []],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    ['/api/settings/catalog-providers', empty],
    [/\/api\/vehicles\/[^/]+\/notices/, empty],
    ['/api/purchase-orders/capped-count', { count: 0, isCapped: false }],
    [/\/api\/workshop-orders\/[^/]+\/(tyre-measurements|measurements)/, empty],
    ['/api/vehicles/pickerl-due', empty],
    ['/api/vehicle-stock/gewaehrleistung-due', empty],
  ]
  await mockEstimateSignatureReads(page)
  for (const [matcher, body] of stubs) {
    await page.route(AutoCorePage.apiRouteMatcher(matcher), (route) => route.fulfill({ status: 200, json: body }))
  }
  for (const matcher of [
    /\/api\/workshop-orders\/inspection-device-sources/,
    /\/api\/workshop\/orders\/[^/]+\/mechanic-findings/,
    /\/api\/finance\/settings/,
    /\/api\/vehicles\/[^/]+\/inspection-records/,
    /\/api\/tyre-sets\/by-vehicle\//,
    /\/api\/saved-views/,
    /\/api\/vehicles\/[^/]+(\?.*)?$/,
    /\/api\/workshop\/orders\/[^/]+\/communications/,
    /\/api\/workshop\/orders\/[^/]+\/warranty-claims/,
  ]) {
    await page.route(matcher, (route) => route.fulfill({ status: 200, json: empty }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${id}/check-in`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(options.checkIn ?? null) }),
  )
  const build = (next: string) => createMockWorkshopOrder({ id, order_number: orderNumber, status: next, tasks })
  let current = build(status)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${id}`), (route) => route.fulfill({ status: 200, json: current }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${id}/estimates`), (route) =>
    route.fulfill({ status: 200, json: { data: options.estimates ?? [] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${id}/cancel-preview`), (route) =>
    route.fulfill({ status: 200, json: { stagedParts: [], customerNotice: null } }),
  )
  const cancelCalls: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${id}/cancel`), (route) => {
    cancelCalls.push(route.request().method())
    if (options.cancel) return route.fulfill({ status: options.cancel.status, json: options.cancel.body })
    current = build('CANCELLED')
    return route.fulfill({ status: 200, json: current })
  })
  return { cancelCalls }
}
