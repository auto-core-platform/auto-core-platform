import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

/** AUT-1954: intake hits show the live order or appointment and offer the matching main action. */
const OWNER = { id: 'cus-huber', first_name: 'Anna', last_name: 'Huber', email: 'huber@example.com' }
const GOLF_ORDER = {
  id: 'wo-1', order_number: 'WO-2026-0001', status: 'SCHEDULED',
  scheduled_start_at: '2026-12-07T07:00:00.000Z', updated_at: '2026-12-01T07:00:00.000Z',
}
const FABIA_ORDER = {
  id: 'wo-9', order_number: 'WO-2026-0009', status: 'INTAKE',
  scheduled_start_at: null, updated_at: '2026-12-10T06:12:00.000Z',
}
const vehicle = (id: string, make: string, model: string, plate: string, active_order: unknown) => ({
  id, year: 2021, make, model, vin: `VIN${id}`, plate, customer: OWNER, active_order,
  active_orders: active_order ? [active_order] : [],
})
const HITS = [
  vehicle('veh-fabia', 'Skoda', 'Fabia', 'W-3301UA', FABIA_ORDER),
  vehicle('veh-golf', 'VW', 'Golf 8', 'W-123UA', GOLF_ORDER),
  vehicle('veh-polo', 'VW', 'Polo', 'W-777UA', null),
]
const SEARCH = { data: { vehicles: HITS, customers: [{ ...OWNER, vehicles: HITS }] }, meta: { total: 4, page: 1, limit: 100, totalPages: 1 } }
const EMPTY = { data: { vehicles: [], customers: [] }, meta: { total: 0, page: 1, limit: 100, totalPages: 0 } }
const PERMISSIONS = ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create']

async function mockOrderPage(page: Page) {
  const order = createMockWorkshopOrder({
    id: 'wo-9',
    order_number: 'WO-2026-0009',
    status: 'INTAKE',
    customer: createMockCustomer({ id: OWNER.id, first_name: OWNER.first_name, last_name: OWNER.last_name }),
  })
  const json = (path: string | RegExp, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback(),
    )
  // Registered first, so every specific mock below wins: the order page's side requests get an empty list.
  await page.route(/\/api\//, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: { data: [] } }) : route.fallback(),
  )
  await json('/api/workshop/orders/wo-9', order)
  await json('/api/vehicles/veh-123', order.vehicle)
  await json('/api/workshop/orders/wo-9/estimates', { data: [] })
  await json('/api/workshop/orders/wo-9/communications', { data: [] })
  await json('/api/workshop/resources', { mechanics: [], bays: [] })
  await json(/\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
}

async function open(page: Page, body: unknown, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), PERMISSIONS)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vehicles\/[^/]+\/notices/), (route) =>
    route.fulfill({ json: { data: [], open_count: 0 } }),
  )
  await mockEmptyLastOdometer(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
      : route.fallback(),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Huber')
}

for (const viewport of [{ width: 375, height: 900 }, { width: 1280, height: 900 }]) {
  test.describe(`AUT-1954 Annahme-Treffer mit Auftrag (${viewport.width}px)`, () => {
    test('WHEN searching Huber THEN each hit shows order number, status and time and the matching action', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await open(page, SEARCH, viewport)
      const lines = page.getByTestId('intake-active-order')
      await expect(lines).toHaveCount(4)
      await expect(lines.first()).toContainText(/^Annahme seit 10\.12\.2026, \d{2}:\d{2} · WO-2026-0009$/)
      await expect(lines.nth(1)).toContainText(/^Termin 07\.12\.2026, \d{2}:\d{2} · WO-2026-0001$/)
      await expect(page.getByRole('link', { name: 'Auftrag öffnen' }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Termin annehmen' }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Annehmen', exact: true })).toBeVisible()
      for (const action of [page.getByRole('link', { name: 'Auftrag öffnen' }).first(), page.getByRole('button', { name: 'Termin annehmen' }).first()]) {
        const box = await action.boundingBox()
        if (viewport.width < 768) expect(box?.height).toBeGreaterThanOrEqual(44)
      }
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1954-intake-hits-de-${viewport.width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN accepting the appointment THEN the intake form opens for the Golf', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await open(page, SEARCH, viewport)
      // The shared intake dialog loads the picked vehicle by id.
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-golf'), (route) => route.fulfill({ json: HITS[1] }))
      // ...and its owner, otherwise the request reaches the missing backend (502).
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${OWNER.id}`), (route) => route.fulfill({ json: OWNER }))
      await page.getByRole('button', { name: 'Termin annehmen' }).first().click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('Golf 8')
      await expect(dialog.getByLabel('Kilometerstand (km)', { exact: true })).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1954-accept-appointment-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN opening the order of the Fabia THEN the order page is shown', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockOrderPage(page)
      await open(page, SEARCH, viewport)
      await page.getByRole('link', { name: 'Auftrag öffnen' }).first().click()
      await expect(page).toHaveURL(/\/workshop\/orders\/wo-9$/)
      await expect(page.getByText('WO-2026-0009').first()).toBeVisible()
      await expect(page.getByText('Annahme').first()).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1954-open-order-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN nothing matches THEN the empty state offers a new vehicle', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await open(page, EMPTY, viewport)
      await expect(page.getByText('Keine Treffer.')).toBeVisible()
      await expect(page.getByTestId('intake-active-order')).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1954-intake-empty-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
