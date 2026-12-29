import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

type CheckInStatus = 'DRAFT' | 'COMPLETED'

function json(body: unknown, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

function checkInRecord(orderId: string, status: CheckInStatus) {
  return {
    id: '52000000-0000-4000-8000-000000000001', workshop_order_id: orderId, status, revision: 1,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [] as string[],
    odometer: null, fuel_level: null, inspection_id: null, content_sha256: null, completed_at: null,
    pdf_sha256: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }
}

/** Everything the order and check-in pages load for one order, so a flow that ends there has no unmocked requests. */
export async function mockCheckInPage(page: Page, order: { id: string }, vehicle: unknown, checkInStatus: CheckInStatus = 'DRAFT') {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/check-in`), (route) => {
    const method = route.request().method()
    if (method === 'PATCH') return route.fulfill(json({ ...checkInRecord(order.id, 'DRAFT'), revision: 2, odometer: 88000, fuel_level: 60 }))
    return route.fulfill(json(checkInRecord(order.id, checkInStatus), method === 'POST' ? 201 : 200))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/check-in/media`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/check-in/addenda`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/check-in/inspection`), (route) => route.fulfill({ status: 404 }))
  for (const sub of ['estimates', 'mechanic-findings', 'communications']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/${sub}`), (route) => route.fulfill(json([])))
  }
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) => route.fulfill(json([])))
  await page.route(/\/api\/vehicles\/[^/]+\/(notices|inspection-records)/, (route) => route.fulfill(json({ data: [] })))
  await page.route(/\/api\/vehicles\/[^/?]+$/, (route) => route.fulfill(json(vehicle)))
  await page.route(/\/api\/(workshop-orders\/([^/]+\/(measurements|tyre-measurements(\/media)?)|inspection-device-sources)|settings\/catalog-providers)/, (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) => route.fulfill(json({})))
}
