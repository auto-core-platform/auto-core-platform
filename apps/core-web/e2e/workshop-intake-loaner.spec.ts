import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'

/** AUT-1953: the intake dialog books a free loaner for the new order without leaving the module. */
const SEARCH_RESULT = {
  data: {
    vehicles: [
      {
        id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-1953',
        customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
      },
    ],
    customers: [],
  },
}

const loaner = (id: string, displayName: string) => ({
  id, siteId: 'site-1', vehicleId: `veh-${id}`, displayName, status: 'AVAILABLE', dailyRateCents: null,
  insuranceNote: null, active: true, createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-01T10:00:00.000Z',
})

const AVAILABILITY = {
  data: [
    { vehicle: loaner('l1', 'W-ERS1UA'), available: true },
    { vehicle: loaner('l2', 'W-ERS2UA'), available: false },
  ],
  from: '2026-12-10T08:00:00.000Z',
  to: '2026-12-10T22:59:00.000Z',
}

const OPERATOR = [
  'customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create',
  'loaner.booking.create', 'loaner.vehicle.availability.read',
]

async function openDialog(page: Page, permissions: string[], viewport = { width: 1280, height: 900 }) {
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: SEARCH_RESULT }))
  await page.route(/\/api\/workshop\/loaner-vehicles\/availability/, (route) => route.fulfill({ json: AVAILABILITY }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) => route.fulfill({ json: SEARCH_RESULT.data.vehicles[0] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => route.fulfill({ json: { id: 'cus-1', phone: null } }))
  await page.route(/\/api\/vehicles\/veh-1\/notices/, (route) => route.fulfill({ json: { data: [] } }))
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Skoda')
  await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
  await page.getByLabel('Kilometerstand (km)', { exact: true }).fill('12000')
  await page.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
}

test.describe('AUT-1953: Ersatzwagen bei der Annahme', () => {
  test('WHEN loaner needed THEN free and occupied loaners show and the booking is linked to the new order', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    let booking: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ status: 201, json: { id: 'order-1953', order_number: 'WO-1953', tasks: [] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), (route) => {
      booking = route.request().postDataJSON() as Record<string, unknown>
      return route.fulfill({ status: 201, json: { id: 'booking-1' } })
    })
    await mockEmptyLastOdometer(page)
    await openDialog(page, OPERATOR)
    await page.getByLabel('Ersatzwagen benötigt').click()
    await expect(page.getByText('Heute', { exact: true })).toBeVisible()
    await expect(page.getByText('Frei', { exact: true })).toBeVisible()
    await expect(page.getByText('Belegt', { exact: true })).toBeVisible()
    await expect(page.getByLabel('W-ERS2UA')).toBeDisabled()
    await page.getByLabel('W-ERS1UA').check()
    await expect(page.getByLabel('W-ERS1UA')).toBeChecked()
    await testInfo.attach('intake-loaner-picker-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('dialog').getByRole('button', { name: 'Auftrag anlegen', exact: true }).click()
    await expect.poll(() => booking?.workshopOrderId).toBe('order-1953')
    expect(booking).toMatchObject({ loanerVehicleId: 'l1', customerId: 'cus-1' })
    expect(errors).toEqual([])
  })

  test('WHEN opened on a phone THEN the loaner list is usable at 375px', async ({ page }, testInfo) => {
    await openDialog(page, OPERATOR, { width: 375, height: 800 })
    await page.getByText('Ersatzwagen benötigt').click()
    const row = page.getByLabel('W-ERS1UA')
    await expect(row).toBeVisible()
    await row.scrollIntoViewIfNeeded()
    const toggle = await page.getByText('Ersatzwagen benötigt').boundingBox()
    const rowBox = await page.locator('label', { has: row }).boundingBox()
    expect(toggle?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(rowBox?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('intake-loaner-picker-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the member lacks loaner permissions THEN the dialog has no loaner block', async ({ page }, testInfo) => {
    await openDialog(page, ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create'])
    await expect(page.getByLabel('Kilometerstand (km)', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Ersatzwagen benötigt')).toHaveCount(0)
    await testInfo.attach('intake-loaner-hidden-no-permission-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
