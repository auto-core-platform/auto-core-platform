import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const handedOverBooking = {
  id: 'booking-print-1',
  loanerVehicleId: 'loaner-1',
  workshopOrderId: null,
  customerId: 'cust-pilot',
  plannedFrom: '2026-10-10T08:00:00.000Z',
  plannedTo: '2026-10-12T18:00:00.000Z',
  status: 'HANDED_OVER',
  handedOverAt: '2026-10-10T08:05:00.000Z',
  returnedAt: null,
  odometerOut: 15000,
  odometerIn: null,
  fuelOut: 80,
  fuelIn: null,
  damageNotesOut: 'Kratzer vorne links',
  damageNotesIn: null,
  driverLicenceChecked: true,
  licenceCheckedById: 'emp-1',
  licenceCheckedByName: 'Sabine Berater',
  notes: null,
  createdAt: '2026-10-09T10:00:00.000Z',
  updatedAt: '2026-10-10T08:05:00.000Z',
  customer: {
    id: 'cust-pilot',
    firstName: 'Johanna',
    lastName: 'Huber',
    companyName: null,
    phone: '+43 664 1234567',
    addressStreet: 'Hauptstraße 12',
    addressZip: '1010',
    addressCity: 'Wien',
    addressCountry: 'AT',
  },
  loanerVehicle: {
    id: 'loaner-1',
    displayName: 'Ersatzwagen 3',
    siteId: 'site-1',
    dailyRateCents: 4500,
    insuranceNote: 'Selbstbehalt 500 €',
    vehicle: { make: 'Renault', model: 'Captur', year: 2022, plate: 'W-ERS3UA', vin: 'VF1RJA00123456789' },
    legalEntity: {
      name: 'Autohaus Muster GmbH',
      addressStreet: 'Werkstattgasse 1',
      addressLine2: null,
      addressZip: '1020',
      addressCity: 'Wien',
      phone: '+43 1 5555',
      email: 'office@example.test',
      vatId: null,
    },
  },
}

async function setup(page: Page, booking: unknown) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
  await page.route(
    AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-print-1'),
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(booking) }),
  )
}

test.describe('Loaner handover protocol (AUT-2010)', () => {
  test('shows plate, VIN, customer address, phone, letterhead, terms and formatted values', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await setup(page, handedOverBooking)
    await page.goto('/workshop/loaner-bookings/booking-print-1/print')

    await expect(page.getByTestId('loaner-print-letterhead')).toContainText('Autohaus Muster GmbH')
    await expect(page.getByText('W-ERS3UA')).toBeVisible()
    await expect(page.getByText('VF1RJA00123456789')).toBeVisible()
    await expect(page.getByText('Hauptstraße 12, 1010 Wien')).toBeVisible()
    await expect(page.getByText('+43 664 1234567')).toBeVisible()
    await expect(page.getByText('15.000 km')).toBeVisible()
    await expect(page.getByText('80 %')).toBeVisible()
    await expect(page.getByText('Ja, geprüft von Sabine Berater')).toBeVisible()
    await expect(page.getByTestId('loaner-print-terms')).toContainText('Selbstbehalt 500 €')
    await expect(page.getByText('Datum, Ort').first()).toBeVisible()
    // AUT-3986: the signed amount is what the customer pays per day.
    await expect(page.getByTestId('loaner-print-terms')).toContainText(/Tagessatz inkl\. USt\s*€\s*45,00/)
    expect(problems).toEqual([])
    await testInfo.attach('loaner-protocol-complete-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('AUT-3986: protocol names the daily rate as incl. VAT in English at 375px', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await setup(page, handedOverBooking)
    await page.goto('/workshop/loaner-bookings/booking-print-1/print')
    const terms = page.getByTestId('loaner-print-terms')
    await expect(terms).toContainText('Daily rate incl. VAT')
    await expect(terms).toContainText('€ 45,00')
    // The fixed bottom navigation must not cover the rate in the screenshot.
    await terms.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    expect(problems).toEqual([])
    await testInfo.attach('loaner-protocol-rate-incl-vat-en-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('print preview keeps the protocol content and hides actions', async ({ page }, testInfo) => {
    await setup(page, handedOverBooking)
    await page.goto('/workshop/loaner-bookings/booking-print-1/print')
    await page.emulateMedia({ media: 'print' })
    await expect(page.getByText('W-ERS3UA')).toBeVisible()
    await expect(page.locator('.loaner-print-actions')).toBeHidden()
    await testInfo.attach('loaner-protocol-print-preview-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('missing data falls back to dashes and no checker name; fits 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setup(page, {
      ...handedOverBooking,
      licenceCheckedById: null,
      licenceCheckedByName: null,
      customer: { ...handedOverBooking.customer, phone: null, addressStreet: null, addressZip: null, addressCity: null },
      loanerVehicle: { ...handedOverBooking.loanerVehicle, vehicle: null, legalEntity: null, dailyRateCents: null },
    })
    await page.goto('/workshop/loaner-bookings/booking-print-1/print')
    await expect(page.getByRole('heading', { name: 'Konditionen' })).toBeVisible()
    await expect(page.getByTestId('loaner-print-letterhead')).toHaveCount(0)
    await expect(page.getByText('Ja', { exact: true })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await testInfo.attach('loaner-protocol-missing-data-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
