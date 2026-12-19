import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import DE_WORKSHOP from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockWorkshopOrder } from './utils/mock-factories'

/** AUT-2496: opening the check-in creates exactly one record and never toasts CHECK_IN_EXISTS. */
const ORDER_ID = 'order-aut2496'
const CHECK_IN_ID = '52000000-0000-4000-8000-000000002496'
const PERMISSIONS = ['workshop.order.read', 'workshop.order.register', 'workshop.order.create']

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

function checkInRecord() {
  return {
    id: CHECK_IN_ID, workshop_order_id: ORDER_ID, status: 'DRAFT', revision: 1,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [] as string[],
    odometer: null, fuel_level: null, inspection_id: null, content_sha256: null, completed_at: null,
    pdf_sha256: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }
}

/** Mirrors the API: first POST creates (201), any later POST with another id answers 409 CHECK_IN_EXISTS. */
async function mockCheckInApi(page: Page, existing: boolean) {
  const calls = { post: 0, get: 0 }
  let created = existing
  await page.addInitScript(([p]) => {
    window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p))
    window.localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  }, [PERMISSIONS] as const)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (r) => r.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (r) => r.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (r) => r.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (r) =>
    r.fulfill(json(createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-2496', status: 'INTAKE' }))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (r) => {
    if (r.request().method() === 'POST') {
      calls.post += 1
      if (created) return r.fulfill(json({ code: 'CHECK_IN_EXISTS', message: 'exists' }, 409))
      created = true
      return r.fulfill(json(checkInRecord(), 201))
    }
    calls.get += 1
    return created ? r.fulfill(json(checkInRecord())) : r.fulfill(json(null))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), (r) => r.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/inspection`), (r) => r.fulfill({ status: 404 }))
  await page.route(/\/api\/(workshop-orders\/order-aut2496\/(measurements|tyre-measurements(\/media)?)|inspection-device-sources|settings\/catalog-providers)/, (r) =>
    r.fulfill(json({ data: [] })),
  )
  return calls
}

const existsToast = (page: Page) => page.getByText(/existiert bereits eine Annahme/)

for (const width of [375, 1280]) {
  test.describe(`AUT-2496: Fahrzeugannahme öffnen at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN an order without check-in is opened THEN exactly one POST and no toast', async ({ page }, testInfo) => {
      const calls = await mockCheckInApi(page, false)
      await page.goto(`/workshop/orders/${ORDER_ID}/check-in`)
      await expect(page.locator('#check-in-odometer')).toBeVisible()
      await page.waitForTimeout(500)
      expect(calls.post).toBe(1)
      await expect(existsToast(page)).toHaveCount(0)
      await testInfo.attach(`aut-2496-open-new-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a check-in exists THEN it is loaded by GET and never POSTed', async ({ page }, testInfo) => {
      const calls = await mockCheckInApi(page, true)
      await page.goto(`/workshop/orders/${ORDER_ID}/check-in`)
      await expect(page.locator('#check-in-odometer')).toBeVisible()
      expect(calls.post).toBe(0)
      expect(calls.get).toBeGreaterThan(0)
      await expect(existsToast(page)).toHaveCount(0)
      await testInfo.attach(`aut-2496-open-existing-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the page is reloaded THEN there is still one POST and no toast', async ({ page }, testInfo) => {
      const calls = await mockCheckInApi(page, false)
      await page.goto(`/workshop/orders/${ORDER_ID}/check-in`)
      await expect(page.locator('#check-in-odometer')).toBeVisible()
      await page.reload()
      await expect(page.locator('#check-in-odometer')).toBeVisible()
      await page.waitForTimeout(500)
      expect(calls.post).toBe(1)
      await expect(existsToast(page)).toHaveCount(0)
      await expect(page.getByText(DE_WORKSHOP.checkIn.actions.retry)).toHaveCount(0)
      await testInfo.attach(`aut-2496-reload-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
