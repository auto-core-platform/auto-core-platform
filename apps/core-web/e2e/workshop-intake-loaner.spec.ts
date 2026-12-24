import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'

/** AUT-1953 / AUT-3981: the intake dialog books a loaner that is free for the order's period. */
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

/** Fixed clock of the browser: 12 March 2030, 10:00 in Vienna. */
const NOW = new Date('2030-03-12T09:00:00.000Z')
/** The first car is reserved from here on; the second one is always taken. */
const L1_RESERVED_FROM = new Date('2030-03-13T18:00:00.000Z')

function availability(url: string) {
  const params = new URL(url).searchParams
  const to = params.get('to') ?? ''
  return {
    data: [
      { vehicle: loaner('l1', 'W-ERS1UA'), available: new Date(to) <= L1_RESERVED_FROM },
      { vehicle: loaner('l2', 'W-ERS2UA'), available: false },
    ],
    from: params.get('from'),
    to,
  }
}

const OPERATOR = [
  'customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create',
  'loaner.booking.create', 'loaner.vehicle.availability.read',
]

async function openDialog(page: Page, permissions: string[], viewport = { width: 1280, height: 900 }) {
  await page.setViewportSize(viewport)
  await page.clock.setFixedTime(NOW)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: SEARCH_RESULT }))
  await page.route(/\/api\/workshop\/loaner-vehicles\/availability/, (route) => route.fulfill({ json: availability(route.request().url()) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) => route.fulfill({ json: SEARCH_RESULT.data.vehicles[0] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => route.fulfill({ json: { id: 'cus-1', phone: null } }))
  await page.route(/\/api\/vehicles\/veh-1\/notices/, (route) => route.fulfill({ json: { data: [] } }))
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Skoda')
  await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
  await page.getByLabel('Kilometerstand (km)', { exact: true }).fill('12000')
  await page.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
}

async function captureBooking(page: Page) {
  const booking: { body?: Record<string, unknown> } = {}
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 201, json: { id: 'order-1953', order_number: 'WO-1953', tasks: [] } })
      : route.fulfill({ json: { data: [] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), (route) => {
    booking.body = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({ status: 201, json: { id: 'booking-1' } })
  })
  await mockEmptyLastOdometer(page)
  return booking
}

const submit = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Auftrag anlegen', exact: true }).click()

test.describe('AUT-1953: Ersatzwagen bei der Annahme', () => {
  test('WHEN the pickup is promised for tomorrow 17:00 THEN the loaner is booked until then', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const booking = await captureBooking(page)
    await openDialog(page, OPERATOR)
    await page.getByRole('button', { name: 'Morgen 17:00' }).click()
    await page.getByLabel('Ersatzwagen benötigt').click()
    await expect(page.getByLabel('Von', { exact: true })).toHaveValue('12.03.2030')
    await expect(page.getByLabel('Von Uhrzeit')).toHaveValue('10:00')
    await expect(page.getByLabel('Bis', { exact: true })).toHaveValue('13.03.2030')
    await expect(page.getByLabel('Bis Uhrzeit')).toHaveValue('17:00')
    await expect(page.getByText('Frei', { exact: true })).toBeVisible()
    await expect(page.getByText('Belegt', { exact: true })).toBeVisible()
    await expect(page.getByLabel('W-ERS2UA')).toBeDisabled()
    await page.getByLabel('W-ERS1UA').check()
    await page.getByTestId('intake-loaner').scrollIntoViewIfNeeded()
    await testInfo.attach('intake-loaner-until-pickup-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await submit(page)
    await expect.poll(() => booking.body).toMatchObject({
      loanerVehicleId: 'l1',
      customerId: 'cus-1',
      workshopOrderId: 'order-1953',
      plannedFrom: NOW.toISOString(),
      plannedTo: '2030-03-13T16:00:00.000Z',
    })
    expect(errors).toEqual([])
  })

  test('WHEN nothing is promised THEN the period is the one of booking from the order', async ({ page }, testInfo) => {
    const booking = await captureBooking(page)
    await openDialog(page, OPERATOR)
    await page.getByLabel('Ersatzwagen benötigt').click()
    await expect(page.getByLabel('Bis', { exact: true })).toHaveValue('13.03.2030')
    await expect(page.getByLabel('Bis Uhrzeit')).toHaveValue('10:00')
    await page.getByLabel('W-ERS1UA').check()
    await page.getByTestId('intake-loaner').scrollIntoViewIfNeeded()
    await testInfo.attach('intake-loaner-default-period-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await submit(page)
    await expect.poll(() => booking.body?.plannedTo).toBe('2030-03-13T09:00:00.000Z')
  })

  test('WHEN the period is changed THEN free and occupied follow it and no occupied car is booked', async ({ page }, testInfo) => {
    const booking = await captureBooking(page)
    await openDialog(page, OPERATOR)
    await page.getByLabel('Ersatzwagen benötigt').click()
    await page.getByLabel('W-ERS1UA').check()
    await page.getByLabel('Bis', { exact: true }).fill('15.03.2030')
    await expect(page.getByLabel('W-ERS1UA')).toBeDisabled()
    await expect(page.getByLabel('W-ERS1UA')).not.toBeChecked()
    await expect(page.getByText('Belegt', { exact: true })).toHaveCount(2)
    await page.getByTestId('intake-loaner').scrollIntoViewIfNeeded()
    await testInfo.attach('intake-loaner-occupied-in-period-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await submit(page)
    await expect(page).toHaveURL(/order-1953/)
    expect(booking.body).toBeUndefined()
  })

  test('WHEN the end is before the start THEN the dialog says so and offers no car', async ({ page }, testInfo) => {
    await openDialog(page, OPERATOR)
    await page.getByLabel('Ersatzwagen benötigt').click()
    await page.getByLabel('Bis', { exact: true }).fill('11.03.2030')
    await expect(page.getByTestId('intake-loaner').getByRole('alert')).toBeVisible()
    await expect(page.getByLabel('W-ERS1UA')).toHaveCount(0)
    await page.getByTestId('intake-loaner').scrollIntoViewIfNeeded()
    await testInfo.attach('intake-loaner-invalid-period-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN there is no loaner car THEN the dialog shows the empty state', async ({ page }, testInfo) => {
    await openDialog(page, OPERATOR)
    await page.route(/\/api\/workshop\/loaner-vehicles\/availability/, (route) => route.fulfill({ json: { data: [] } }))
    await page.getByLabel('Ersatzwagen benötigt').click()
    await expect(page.getByText('Keine Ersatzwagen vorhanden')).toBeVisible()
    await page.getByTestId('intake-loaner').scrollIntoViewIfNeeded()
    await testInfo.attach('intake-loaner-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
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
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await page.getByLabel('Bis', { exact: true }).scrollIntoViewIfNeeded()
    await testInfo.attach('intake-loaner-picker-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the member lacks loaner permissions THEN the dialog has no loaner block', async ({ page }, testInfo) => {
    await openDialog(page, ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create'])
    await expect(page.getByLabel('Kilometerstand (km)', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Ersatzwagen benötigt')).toHaveCount(0)
    await testInfo.attach('intake-loaner-hidden-no-permission-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
