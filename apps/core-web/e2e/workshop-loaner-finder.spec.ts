import { test, expect, type Locator, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { heightOf } from './utils/height-of'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'

/** AUT-3983: "which car is free from … to …" on /workshop/loaner-vehicles with a fleet of 22. */

const DAY_MS = 86_400_000
const FLEET_SIZE = 22

/** Relative to the test run, never a calendar date. */
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString()

function loaner(index: number) {
  const number = String(index).padStart(2, '0')
  return {
    id: `loaner-${index}`,
    siteId: 'site-1',
    vehicleId: `veh-${index}`,
    displayName: `Ersatz ${number}`,
    status: index === 4 ? 'MAINTENANCE' : 'AVAILABLE',
    dailyRateCents: null,
    insuranceNote: null,
    active: true,
    prepareAfterReturn: false,
    createdAt: inDays(-30),
    updatedAt: inDays(-30),
    vehicle: { id: `veh-${index}`, make: 'VW', model: 'Polo', year: 2022, plate: `W-ERS ${number}`, vin: null },
  }
}

function booking(vehicle: number, status: 'RESERVED' | 'HANDED_OVER', fromDays: number, toDays: number, lastName: string) {
  return {
    id: `booking-${vehicle}`,
    loanerVehicleId: `loaner-${vehicle}`,
    workshopOrderId: null,
    customerId: `cust-${vehicle}`,
    plannedFrom: inDays(fromDays),
    plannedTo: inDays(toDays),
    status,
    handedOverAt: status === 'HANDED_OVER' ? inDays(fromDays) : null,
    returnedAt: null,
    odometerOut: null,
    odometerIn: null,
    fuelOut: null,
    fuelIn: null,
    driverLicenceChecked: false,
    licenceCheckedById: null,
    notes: null,
    createdAt: inDays(-5),
    updatedAt: inDays(-5),
    customer: { id: `cust-${vehicle}`, firstName: 'Demo', lastName, companyName: null },
  }
}

const FLEET = Array.from({ length: FLEET_SIZE }, (_, index) => loaner(index + 1))
// 1: with the customer, 2: overdue, 3: reserved from tomorrow on, 4: in the workshop; the rest is free.
const BOOKINGS = [
  booking(1, 'HANDED_OVER', -1, 4, 'Unterwegs'),
  booking(2, 'HANDED_OVER', -5, -2, 'Spaet'),
  booking(3, 'RESERVED', 0.5, 3, 'Geplant'),
]

async function json(page: Page, path: string, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback()
      return
    }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function setup(page: Page, options: { availabilityStatus?: number } = {}) {
  const posted: Array<Record<string, unknown>> = []
  await mockScopeContextHandshake(page)
  await json(page, '/api/me/sites', [])
  await json(page, '/api/saved-views', { data: [] })
  await json(page, '/api/workshop/orders', createMockListResponse([]))
  await json(page, '/api/customers', createMockListResponse([createMockCustomer({ id: 'cust-pilot', first_name: 'Max', last_name: 'Mustermann' })]))
  await json(page, '/api/workshop/loaner-vehicles', { data: FLEET })
  await json(page, '/api/workshop/loaner-bookings', { data: BOOKINGS })
  await json(page, '/api/workshop/loaner-bookings/overdue', { data: [BOOKINGS[1]] })
  await json(page, '/api/workshop/loaner-bookings/not-picked-up', { data: [] })
  await json(page, '/api/workshop/loaner-fees', { data: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/availability'), async (route) => {
    const url = new URL(route.request().url())
    const from = new Date(url.searchParams.get('from') ?? '')
    const to = new Date(url.searchParams.get('to') ?? '')
    const blocked = (id: string) =>
      BOOKINGS.some(
        (entry) =>
          entry.loanerVehicleId === id &&
          new Date(entry.plannedFrom) < to &&
          (new Date(entry.plannedTo) > from || (entry.status === 'HANDED_OVER' && new Date(entry.plannedTo) <= new Date())),
      )
    await route.fulfill({
      status: options.availabilityStatus ?? 200,
      contentType: 'application/json',
      body: JSON.stringify({
        from: from.toISOString(),
        to: to.toISOString(),
        asOf: new Date().toISOString(),
        data: FLEET.map((vehicle) => ({ vehicle, available: vehicle.status !== 'MAINTENANCE' && !blocked(vehicle.id) })),
      }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    posted.push(route.request().postDataJSON() as Record<string, unknown>)
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(BOOKINGS[2]) })
  })
  return posted
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const rows = (page: Page) => page.locator('[data-table-row="true"]')
const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

for (const viewport of [
  { name: 'de-1280', width: 1280, height: 800 },
  { name: 'de-768', width: 768, height: 1024 },
  { name: 'de-390', width: 390, height: 844 },
]) {
  test.describe(`AUT-3983 loaner finder (${viewport.name})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test('WHEN a period is picked THEN free vehicles come first and one is booked in 5 clicks with the period prefilled', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posted = await setup(page)
      await page.goto('/workshop/loaner-vehicles')
      await expect(rows(page)).toHaveCount(FLEET_SIZE)

      let clicks = 0
      const click = async (locator: Locator) => {
        clicks += 1
        await locator.click()
      }

      await click(page.getByRole('radio', { name: '2 Tage' }))
      await expect(rows(page).first()).toContainText('Ersatz 05')
      await expect(rows(page).first().getByRole('button', { name: 'Ersatz 05 buchen' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Ersatz 01 buchen' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Ersatz 03 buchen' })).toHaveCount(0)
      const from = await page.getByLabel('Frei von').inputValue()
      const to = await page.getByLabel('bis', { exact: true }).inputValue()
      expect(await noHorizontalScroll(page)).toBe(true)
      // "Buchen" is reachable without scrolling sideways, also inside the table.
      const book = rows(page).first().getByRole('button', { name: 'Ersatz 05 buchen' })
      await rows(page).first().scrollIntoViewIfNeeded()
      await expect(async () => {
        const box = await book.boundingBox()
        expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44)
        expect(Math.round((box?.x ?? 0) + (box?.width ?? 0))).toBeLessThanOrEqual(viewport.width)
      }).toPass()
      await rows(page).nth(2).scrollIntoViewIfNeeded()
      await shot(page, testInfo, `loaner-finder-free-first-${viewport.name}`)

      await click(page.getByRole('button', { name: 'Ersatz 05 buchen' }))
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('booking-vehicle')).toContainText('W-ERS 05')
      await expect(dialog.getByLabel('Geplant von')).toHaveValue(from)
      await expect(dialog.getByLabel('Geplant bis')).toHaveValue(to)
      await shot(page, testInfo, `loaner-finder-dialog-prefilled-${viewport.name}`)

      await click(dialog.getByRole('combobox').first())
      await click(page.getByRole('option', { name: /Max Mustermann/ }))
      await click(dialog.getByRole('button', { name: 'Buchung anlegen' }))

      await expect.poll(() => posted[0]?.loanerVehicleId).toBe('loaner-5')
      expect(clicks).toBeLessThanOrEqual(5)
      await expect(page.getByText('Buchung angelegt')).toBeVisible()
      expect(errors).toEqual([])
    })

    test('WHEN the week view is open THEN each vehicle has a bar per booking and a free day opens the booking', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await setup(page)
      await page.goto('/workshop/loaner-vehicles')
      await page.getByRole('radio', { name: 'Woche' }).click()

      const week = page.getByTestId('loaner-week-view')
      await expect(week.locator('[data-testid^="loaner-week-row-"]')).toHaveCount(FLEET_SIZE)
      await expect(week.getByTestId('loaner-week-bar-booking-1')).toContainText('Unterwegs')
      await expect(week.getByTestId('loaner-week-bar-booking-3')).toContainText('Geplant')
      // The overdue car has no free day, the workshop car neither.
      await expect(week.getByRole('button', { name: /^Ersatz 02 am/ })).toHaveCount(0)
      await expect(week.getByRole('button', { name: /^Ersatz 04 am/ })).toHaveCount(0)
      expect(await noHorizontalScroll(page)).toBe(true)
      await shot(page, testInfo, `loaner-finder-week-${viewport.name}`)

      const gap = week.getByRole('button', { name: /^Ersatz 05 am/ }).last()
      await expect.poll(heightOf(gap)).toBeGreaterThanOrEqual(44)
      await gap.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('booking-vehicle')).toContainText('W-ERS 05')
      await expect(dialog.getByLabel('Geplant von')).toHaveValue(/T08:00$/)
      await expect(dialog.getByLabel('Geplant bis')).toHaveValue(/T18:00$/)
      await shot(page, testInfo, `loaner-finder-week-gap-dialog-${viewport.name}`)
      expect(errors).toEqual([])
    })

    test('WHEN a status is filtered THEN it stands in the URL and survives a reload', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await setup(page)
      await page.goto('/workshop/loaner-vehicles')

      await page.getByRole('radio', { name: 'Überfällig' }).click()
      await expect(page).toHaveURL(/[?&]state=overdue/)
      await expect(rows(page)).toHaveCount(1)
      await page.getByRole('radio', { name: 'In Werkstatt' }).click()
      await expect(page).toHaveURL(/[?&]state=workshop/)
      await expect(rows(page)).toContainText(['Ersatz 04'])
      await page.getByRole('radio', { name: 'Beim Kunden' }).click()
      await expect(page).toHaveURL(/[?&]state=loaned/)
      await expect(rows(page)).toHaveCount(2)

      await page.reload()
      await expect(page.getByRole('radio', { name: 'Beim Kunden' })).toBeChecked()
      await expect(rows(page)).toHaveCount(2)
      await rows(page).last().scrollIntoViewIfNeeded()
      await expect(rows(page).last()).toBeInViewport()
      await shot(page, testInfo, `loaner-finder-status-filter-${viewport.name}`)

      await page.getByRole('radio', { name: 'Frei', exact: true }).click()
      await expect(rows(page)).toHaveCount(FLEET_SIZE - 3)
      await page.getByRole('radio', { name: 'Frei', exact: true }).click()
      await expect(page).not.toHaveURL(/state=/)
      await expect(rows(page)).toHaveCount(FLEET_SIZE)
      expect(errors).toEqual([])
    })

    test('WHEN the period is invalid THEN an error shows and nothing is offered (error state)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await setup(page)
      await page.goto('/workshop/loaner-vehicles?state=free')
      await page.getByLabel('Frei von').fill('2030-06-12T08:00')
      await page.getByLabel('bis', { exact: true }).fill('2030-06-11T08:00')
      await expect(page.getByRole('alert')).toHaveText('Ende muss nach dem Beginn liegen.')
      await expect(page.getByRole('button', { name: /buchen$/ })).toHaveCount(0)
      await shot(page, testInfo, `loaner-finder-invalid-period-${viewport.name}`)
      expect(errors).toEqual([])
    })

    test('WHEN no vehicle matches the filter THEN the list says so (empty state)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await setup(page)
      await page.goto('/workshop/loaner-vehicles?state=workshop')
      await expect(rows(page)).toHaveCount(1)
      await json(page, '/api/workshop/loaner-vehicles', { data: FLEET.filter((vehicle) => vehicle.status !== 'MAINTENANCE') })
      await page.reload()
      const message = page.getByText('Keine Fahrzeuge für diesen Filter.')
      // Centre it: the phone bottom bar covers the lower edge.
      await message.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await expect(message).toBeInViewport()
      await shot(page, testInfo, `loaner-finder-filter-empty-${viewport.name}`)
      expect(errors).toEqual([])
    })
  })
}
