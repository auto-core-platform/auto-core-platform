import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { mockCheckInPage } from './utils/check-in-mocks'
import { createMockWorkshopOrder } from './utils/mock-factories'

/** AUT-3910: the Zulassungsschein supplies customer and vehicle, the order carries everything the dialog shows. */
const CUSTOMER = {
  id: 'cus-1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Muster', phone: '+43 660 1111111',
  address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT',
}
const VEHICLE = { id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-3910', customer: CUSTOMER }
const INTAKE = {
  id: 'intake-1', state: 'AWAITING_REVIEW', failureCode: null,
  evidence: {
    documentKind: 'AT_ZULASSUNGSSCHEIN', warnings: [],
    fields: { holder: { raw: null, normalized: { firstName: 'Anna', lastName: 'Muster' }, uncertainty: 0.1 } },
  },
  matchSnapshot: { cases: [], customers: [], vehicles: [] },
}
const PERMISSIONS = [
  'customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create',
  'loaner.booking.create', 'loaner.vehicle.availability.read', 'workshop.check_in.read', 'invoice.read',
]
const LOANER = {
  vehicle: { id: 'l1', siteId: 'site-1', vehicleId: 'veh-l1', displayName: 'W-ERS1UA', status: 'AVAILABLE', dailyRateCents: null, insuranceNote: null, active: true, createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-01T10:00:00.000Z' },
  available: true,
}

type Sent = { order?: Record<string, unknown>; booking?: Record<string, unknown> }

async function mockApi(page: Page, sent: Sent) {
  let applied = false
  await page.addInitScript((p) => {
    window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p))
    window.localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  }, PERMISSIONS)
  const order = { ...createMockWorkshopOrder({ id: 'order-3910', order_number: 'WO-2026-3910', status: 'INTAKE' }), odometer: 84500, fuel_level: 25 }
  await mockCheckInPage(page, order, VEHICLE)
  const route = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill({ json: body }))
  await route('/api/me/sites', [])
  await route('/api/saved-views', { data: [] })
  await route('/api/auth/scope-context', {})
  await route('/api/vehicles/veh-1', VEHICLE)
  await route('/api/customers/cus-1', CUSTOMER)
  await page.route(/\/api\/vehicles\/veh-1\/notices/, (r) => r.fulfill({ json: { data: [] } }))
  await page.route(/\/api\/workshop\/loaner-vehicles\/availability/, (r) =>
    r.fulfill({ json: { data: [LOANER], from: '2030-01-01T08:00:00.000Z', to: '2030-01-01T22:59:00.000Z' } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (r) =>
    r.request().method() === 'GET' ? r.fulfill({ json: { data: [], total: 0, page: 1, pageSize: 50 } }) : r.fallback(),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes'), (r) => r.fulfill({ status: 201, json: INTAKE }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes/intake-1'), (r) =>
    r.fulfill({
      json: applied ? { ...INTAKE, state: 'APPLIED', appliedCustomerId: 'cus-1', appliedVehicleId: 'veh-1', appliedWorkshopOrderId: null } : INTAKE,
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes/intake-1/apply'), (r) => {
    applied = true
    return r.fulfill({ json: { id: 'intake-1', state: 'APPLIED' } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes/intake-1/order'), (r) => {
    sent.order = r.request().postDataJSON() as Record<string, unknown>
    return r.fulfill({ json: { state: 'APPLIED', workshopOrderId: 'order-3910', capturedSiteId: 'site-1' } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    sent.booking = r.request().postDataJSON() as Record<string, unknown>
    return r.fulfill({ status: 201, json: { id: 'booking-1' } })
  })
  await mockEmptyLastOdometer(page)
}

async function confirmDocument(page: Page, viewport: { width: number; height: number }, sent: Sent) {
  await page.setViewportSize(viewport)
  await mockApi(page, sent)
  await page.goto('/workshop/intake')
  await page.getByRole('button', { name: 'Schnellanlage' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('tab', { name: 'Zulassungsschein' }).click()
  await dialog.getByLabel('Vorderseite (Pflicht)').setInputFiles({ name: 'front.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('scan') })
  await dialog.getByRole('button', { name: 'Hochladen und prüfen' }).click()
  await dialog.getByRole('button', { name: 'Kunde und Fahrzeug bestätigen' }).click()
  // The confirmation toast would cover the footer in the screenshots: wait until it came and went.
  await expect(page.getByText('Kunde und Fahrzeug bestätigt')).toBeVisible()
  await expect(page.getByText('Kunde und Fahrzeug bestätigt')).toHaveCount(0, { timeout: 10_000 })
  return dialog
}

test.describe('AUT-3910: Annahme über Zulassungsschein', () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    test(`WHEN Tankfüllung is empty THEN Auftrag anlegen names the reason (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const sent: Sent = {}
      const dialog = await confirmDocument(page, viewport, sent)
      const create = dialog.getByRole('button', { name: 'Auftrag anlegen', exact: true })
      await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('84500')
      await expect(dialog.getByLabel('Tankfüllung (%)', { exact: true })).toHaveValue('')
      await expect(page.getByTestId('disabled-reason')).toHaveText('Tankfüllung (%) eingeben')
      await expect(create).toBeDisabled()
      expect((await create.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(viewport.width < 640 ? 44 : 32)
      await testInfo.attach(`registration-intake-fuel-missing-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(sent.order).toBeUndefined()
      expect(errors).toEqual([])
    })

    test(`WHEN all fields are filled THEN the order request carries every one of them (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const sent: Sent = {}
      const dialog = await confirmDocument(page, viewport, sent)
      await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('84500')
      await dialog.getByLabel('Tankfüllung (%)', { exact: true }).fill('25')
      await dialog.locator('#order-intake-notes').fill('Bremsen quietschen')
      await dialog.getByLabel('Interne Notiz').fill('Stammkunde')
      await dialog.getByLabel('Termin ab (optional)').fill('10.12.2099')
      await dialog.getByLabel('Termin ab: Uhrzeit').fill('09:00')
      await dialog.getByRole('button', { name: 'Morgen' }).click()
      await dialog.locator('#callbackPhone').fill('+43 660 2222222')
      await dialog.locator('#approvalLimit').fill('250')
      await dialog.getByText('Ersatzwagen benötigt').click()
      await expect(dialog.getByText('Bis Abholung', { exact: true })).toBeVisible()
      await dialog.getByLabel('W-ERS1UA').check()
      const create = dialog.getByRole('button', { name: 'Auftrag anlegen', exact: true })
      await expect(create).toBeEnabled()
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await testInfo.attach(`registration-intake-filled-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])

      await create.click()
      await expect.poll(() => sent.booking?.workshopOrderId).toBe('order-3910')
      expect(sent.order).toEqual({
        odometer: 84500,
        fuelLevel: 25,
        reportedIssue: 'Bremsen quietschen',
        notes: 'Stammkunde',
        pickupPromisedAt: expect.any(String),
        callbackPhone: '+43 660 2222222',
        approvalLimitCents: 25000,
        scheduledStartAt: expect.stringMatching(/^2099-12-10T/),
        scheduledEndAt: expect.stringMatching(/^2099-12-10T/),
      })
      // The loaner is booked until the promised pickup day, not only until tonight.
      const pickupDay = new Date(sent.order?.pickupPromisedAt as string).toDateString()
      expect(new Date(sent.booking?.plannedTo as string).toDateString()).toBe(pickupDay)
      await expect(page).toHaveURL(/\/workshop\/orders\/order-3910\/check-in/)
      await expect(page.locator('#check-in-odometer')).toHaveValue('84500')
      // Covers the order request, the loaner booking and the check-in page.
      expect(errors).toEqual([])
    })
  }
})
