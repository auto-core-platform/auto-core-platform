import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'

/** AUT-1951: after "Annehmen" the advisor lands in the created order. */
const ORDER_ID = 'order-aut1951'
const SEARCH_RESULT = {
  data: {
    vehicles: [
      {
        id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-12345AB',
        customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
      },
    ],
    customers: [],
  },
}

const COPY = {
  de: { search: 'FIN, Kennzeichen, Kunde', start: 'Annehmen', odometer: 'Kilometerstand (km)', fuel: 'Tankfüllung (%)', later: 'Check-in später', toast: 'Auftrag WO-2026-0010 angelegt. Check-in später am Tablet.', open: 'Öffnen', old: 'Service gestartet' },
  en: { search: 'VIN, plate, customer', start: 'Accept', odometer: 'Odometer (km)', fuel: 'Fuel level (%)', later: 'Check-in later', toast: 'Order WO-2026-0010 created. Check-in later on tablet.', open: 'Open', old: 'Service started' },
} as const
type Locale = keyof typeof COPY

async function startService(page: Page, viewport: { width: number; height: number }, locale: Locale) {
  const copy = COPY[locale]
  await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), locale)
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0010' })
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), [
    'customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create',
  ])
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: SEARCH_RESULT }))
  await mockEmptyLastOdometer(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 201, json: order })
      : route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill({ json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/**`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) => route.fulfill({ json: SEARCH_RESULT.data.vehicles[0] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => route.fulfill({ json: { id: 'cus-1', phone: null } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/notices'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill({ json: null }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) => route.fulfill({ json: createMockVehicle({ id: 'veh-123' }) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123/notices'), (route) => route.fulfill({ json: { data: [], open_count: 0 } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/settings/catalog-providers'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/order-aut1951/measurements'), (route) => route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 0 } } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/order-aut1951/tyre-measurements'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/order-aut1951/tyre-measurements/media'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/inspection-device-sources'), (route) => route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 0 } } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123/inspection-records'), (route) => route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 0 } } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-123'), (route) => route.fulfill({ json: [] }))
  await page.goto('/workshop/intake')
  await page.getByPlaceholder(copy.search).fill('W-12345AB')
  await page.getByRole('button', { name: copy.start, exact: true }).first().click()
  await page.getByRole('dialog').getByLabel(copy.odometer, { exact: true }).fill('87450')
  await page.getByRole('dialog').getByLabel(copy.fuel, { exact: true }).fill('25')
  await page.getByRole('dialog').getByRole('button', { name: copy.later, exact: true }).click()
}

test.describe('AUT-1951: Annehmen öffnet den Auftrag', () => {
  for (const locale of ['de', 'en'] as const) {
    for (const [width, height] of [[1280, 800], [375, 800]]) {
      test(`WHEN the advisor starts a service THEN the order opens with a toast naming the number (${locale}-${width})`, { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
        const copy = COPY[locale]
        const errors = trackErrors(page)
        await startService(page, { width, height }, locale)
        await expect(page.getByText(copy.toast)).toBeVisible()
        const toast = page.locator('[data-sonner-toast]').filter({ hasText: copy.toast })
        await expect(toast).toHaveAttribute('data-mounted', 'true')
        await expect(toast).toHaveCSS('opacity', '1')
        await expect(toast.getByRole('button', { name: copy.open, exact: true })).toBeVisible()
        await page.waitForTimeout(400)
        await testInfo.attach(`aut-1951-start-service-toast-${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        await page.getByRole('button', { name: copy.open, exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
        await expect(page.getByRole('heading', { level: 1, name: 'WO-2026-0010' })).toBeVisible()
        await expect(page.getByText(copy.old)).toHaveCount(0)
        expect(errors).toEqual([])
        await testInfo.attach(`aut-1951-start-service-order-opened-${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  }
})
