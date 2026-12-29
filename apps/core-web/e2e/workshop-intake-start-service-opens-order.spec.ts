import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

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
  de: { search: 'FIN, Kennzeichen, Kunde', start: 'Annehmen', odometer: 'Kilometerstand (km)', fuel: 'Tankfüllung (%)', later: 'Später am Tablet', toast: 'Auftrag WO-2026-0010 angelegt. Später am Tablet.', open: 'Öffnen', old: 'Service gestartet' },
  en: { search: 'VIN, plate, customer', start: 'Accept', odometer: 'Odometer (km)', fuel: 'Fuel level (%)', later: 'Later on tablet', toast: 'Order WO-2026-0010 created. Later on tablet.', open: 'Open', old: 'Service started' },
} as const
type Locale = keyof typeof COPY

/** AUT-3922: the car's §57a is overdue and the order the server answers with carries the task. */
const OVERDUE_PICKERL = { due_month: '2020-06', status: 'OVERDUE' }
const PICKERL_TASK = { id: 'task-57a', title: '§57a Begutachtung', status: 'OPEN', is_pickerl: true, line_items: [] }

async function startService(page: Page, viewport: { width: number; height: number }, locale: Locale, pickerl = false) {
  const copy = COPY[locale]
  await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), locale)
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0010', ...(pickerl && { tasks: [PICKERL_TASK] }) })
  const due = pickerl ? { pickerl_due: OVERDUE_PICKERL } : {}
  const hit = { ...SEARCH_RESULT.data.vehicles[0], ...due }
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), [
    'customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create',
    ...(pickerl ? ['vehicle.inspection_record.create', 'vehicle.inspection_record.delete'] : []),
  ])
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: { data: { ...SEARCH_RESULT.data, vehicles: [hit] } } }))
  await mockEmptyLastOdometer(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 201, json: order })
      : route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill({ json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/**`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) => route.fulfill({ json: hit }))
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
  await page.getByRole('dialog').getByLabel(copy.odometer).fill('87450')
  await page.getByRole('dialog').getByLabel(copy.fuel).fill('25')
  if (pickerl) await page.getByRole('dialog').getByRole('checkbox', { name: deWorkshop.orderIntake.pickerlDue.addTask }).check()
  await page.getByRole('dialog').getByRole('button', { name: copy.later, exact: true }).click()
}

test.describe('AUT-3922: fälliges Pickerl bei der Annahme', () => {
  test('WHEN the §57a is overdue and ticked at intake THEN the order opens with the §57a task', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const created = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/api/workshop/orders'))
    await startService(page, { width: 375, height: 812 }, 'de', true)

    expect((await created).postDataJSON()).toMatchObject({ createPickerlTask: true, pickerlWithIntake: true, odometer: 87450, fuelLevel: 25 })
    await page.getByRole('button', { name: COPY.de.open, exact: true }).click()
    await expect(page.getByText(PICKERL_TASK.title).first()).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut-3922-intake-pickerl-task-in-order-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})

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
