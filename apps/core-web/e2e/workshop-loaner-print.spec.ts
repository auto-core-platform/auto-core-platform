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
  dailyRateCents: 4500,
  loanerVehicle: {
    id: 'loaner-1',
    displayName: 'Ersatzwagen 3',
    siteId: 'site-1',
    // Raised since the booking: the protocol keeps the agreed rate (AUT-3994).
    dailyRateCents: 9900,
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

const noDamages = { atHandover: [], newAtReturn: [] }

function damage(id: string, phase: string, zone: string, note: string, hasPhoto = false) {
  return { id, loanerVehicleId: 'loaner-1', bookingId: 'booking-print-1', phase, zone, note, hasPhoto, createdAt: '2026-10-10T08:05:00.000Z' }
}

const PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpH9gAAAABJRU5ErkJggg=='

async function setup(page: Page, booking: unknown, damages: unknown = noDamages) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-print-1/damages'), (route) =>
    route.fulfill({ status: damages ? 200 : 500, contentType: 'application/json', body: JSON.stringify(damages ?? {}) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-print-1/protocol'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ terms: null, signatures: [], damageClaimDueOn: null, damageClaimRule: null }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1/damages/dmg-1/photo'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ photoDataUrl: PHOTO }) }),
  )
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
      dailyRateCents: null,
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

  test('lists damages known at hand-over and new at return, with photos (AUT-3991)', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await setup(
      page,
      { ...handedOverBooking, status: 'RETURNED', returnedAt: '2026-10-12T17:00:00.000Z', damageNotesOut: 'Aschenbecher fehlt' },
      {
        atHandover: [damage('dmg-1', 'HANDOVER', 'FRONT', 'Steinschlag Haube', true)],
        newAtReturn: [damage('dmg-2', 'RETURN', 'REAR', 'Delle Heckklappe')],
      },
    )
    await page.goto('/workshop/loaner-bookings/booking-print-1/print')

    const known = page.getByTestId('loaner-print-known-damages')
    await expect(known).toContainText('Steinschlag Haube')
    await expect(known).toContainText('Front')
    await expect(known).toContainText('10.10.2026')
    await expect(known).not.toContainText('Delle Heckklappe')
    const fresh = page.getByTestId('loaner-print-new-damages')
    await expect(fresh).toContainText('Neu bei Rückgabe')
    await expect(fresh).toContainText('Delle Heckklappe')
    await expect(page.getByText('Aschenbecher fehlt')).toBeVisible()
    await expect(page.getByTestId('loaner-print-damage-photos').getByRole('img')).toBeVisible()
    await page.emulateMedia({ media: 'print' })
    await expect(known).toContainText('Steinschlag Haube')
    expect(problems).toEqual([])
    await testInfo.attach('loaner-protocol-damages-handover-and-return-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('AUT-3992: the deductible stands large at the top of the record (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackErrors(page)
    await setup(page, handedOverBooking)
    // Registered after setup, so it wins over its protocol without terms.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-print-1/protocol'), (route) =>
      route.fulfill({
        json: {
          terms: {
            version: 1,
            language: 'de',
            text: 'Sie haften für Schäden, die Sie verschuldet haben.',
            returnPlace: null,
            deductibleCents: 100000,
            dailyRateCents: 4500,
            freeKm: null,
            pricePerKmCents: null,
            insuranceNote: null,
          },
          signatures: [],
          damageClaimDueOn: null,
          damageClaimRule: null,
        },
      }),
    )
    await page.goto('/workshop/loaner-bookings/booking-print-1/print')

    const box = page.getByTestId('loaner-deductible')
    await expect(box).toContainText(/1\.000,00/)
    await expect(box).toBeInViewport()
    expect(problems).toEqual([])
    await testInfo.attach('loaner-protocol-deductible-top-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('says that no damage is known; fits 375px (AUT-3991)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackErrors(page)
    await setup(page, handedOverBooking)
    await page.goto('/workshop/loaner-bookings/booking-print-1/print')

    await expect(page.getByTestId('loaner-print-known-damages')).toContainText('Keine Schäden bekannt')
    await expect(page.getByTestId('loaner-print-damage-photos')).toHaveCount(0)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
    await testInfo.attach('loaner-protocol-no-known-damage-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('never claims "no damage" when the damages fail to load (AUT-3991)', async ({ page }, testInfo) => {
    await setup(page, handedOverBooking, null)
    await page.goto('/workshop/loaner-bookings/booking-print-1/print')

    const known = page.getByTestId('loaner-print-known-damages')
    await expect(known.getByRole('alert')).toBeVisible({ timeout: 15000 })
    await expect(known).not.toContainText('Keine Schäden bekannt')
    await testInfo.attach('loaner-protocol-damages-load-failed-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
