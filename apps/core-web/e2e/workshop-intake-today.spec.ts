import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockWorkshopOrder } from './utils/mock-factories'

/** AUT-1956: the intake page lists today's appointments before any search. */
const HOUR = 3_600_000
/** Fixed midday (10:00 Vienna) so the day window never depends on the hour the suite runs. */
const NOW = new Date('2026-12-10T09:00:00Z')

function booking(id: string, status: string, offsetMs: number, name: string, plate: string) {
  const start = new Date(NOW.getTime() + offsetMs)
  return {
    orderId: id,
    orderNumber: `WO-${id}`,
    status,
    occupancyKind: 'BOOKING',
    bayId: 'bay-1',
    scheduledStartAt: start.toISOString(),
    scheduledEndAt: new Date(start.getTime() + HOUR).toISOString(),
    customer: { id: `cus-${id}`, displayName: name },
    vehicle: { id: `veh-${id}`, make: 'Skoda', model: 'Octavia', year: 2020, plate },
  }
}

/** A phone appointment (AUT-2836): planned, with a time, but without a bay. */
function withoutBay(id: string, offsetMs: number, name: string, plate: string) {
  // JSON drops the undefined fields, as the planner's unassigned orders have neither.
  return { ...booking(id, 'SCHEDULED', offsetMs, name, plate), bayId: undefined, occupancyKind: undefined }
}

const PLANNER = (bookings: unknown[], unassignedOrders: unknown[] = []) => ({
  unassignedOrders,
  unassignedTotal: unassignedOrders.length,
  timezone: 'Europe/Vienna',
  slotMinutes: 30,
  range: { from: '', to: '' },
  bays: [],
  openings: [],
  holidays: [],
  employeesAway: [],
  bookings,
  onlineRequests: [],
})

const DAY = [
  booking('1001', 'SCHEDULED', 2 * HOUR, 'Anna Muster', 'W-1956A'),
  booking('1002', 'SCHEDULED', -HOUR, 'Clara Verspätet', 'S-1956C'),
  booking('1003', 'INTAKE', -2 * HOUR, 'Bernd Angenommen', 'G-1956B'),
]

function taken(id: string, offsetMs: number, name: string, plate: string, extra: Record<string, unknown> = {}) {
  return {
    orderId: id,
    orderNumber: `WO-${id}`,
    acceptedAt: new Date(NOW.getTime() + offsetMs).toISOString(),
    customer: { id: `cus-${id}`, displayName: name },
    vehicle: { id: `veh-${id}`, make: 'Skoda', model: 'Octavia', year: 2020, plate },
    checkInOpen: false,
    loanerCar: false,
    ...extra,
  }
}

const ACCEPTED = [taken('1003', -2 * HOUR, 'Bernd Angenommen', 'G-1956B')]

async function mockShell(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill({ json: { timezone: 'Europe/Vienna' } }),
  )
}

async function open(
  page: Page,
  bookings: unknown[],
  viewport = { width: 1280, height: 900 },
  permissions?: string[],
  unassigned: unknown[] = [],
  accepted: { acceptedAt: string }[] = ACCEPTED,
) {
  await page.clock.setFixedTime(NOW)
  await page.setViewportSize(viewport)
  await mockShell(page)
  if (permissions) {
    await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  }
  let plannerRange = ''
  // Like the API: accepted orders (walk-ins included) by the time of acceptance.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner/intake-day'), (route) => {
    const url = new URL(route.request().url())
    const [from, to] = [Date.parse(url.searchParams.get('from') ?? ''), Date.parse(url.searchParams.get('to') ?? '')]
    const orders = accepted.filter((order) => Date.parse(order.acceptedAt) >= from && Date.parse(order.acceptedAt) < to)
    return route.fulfill({ json: { timezone: 'Europe/Vienna', orders } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => {
    const url = new URL(route.request().url())
    plannerRange = url.search
    // Like the API: only bookings that start inside the requested range.
    const [from, to] = [Date.parse(url.searchParams.get('from') ?? ''), Date.parse(url.searchParams.get('to') ?? '')]
    // Like the API (PLANNER_RANGE_TOO_LARGE): a window over 8 days is rejected.
    if (to - from > 8 * 24 * HOUR) return route.fulfill({ status: 400, json: { code: 'PLANNER_RANGE_TOO_LARGE' } })
    const inRange = (b: unknown) => {
      const start = Date.parse((b as { scheduledStartAt: string }).scheduledStartAt)
      return start >= from && start < to
    }
    return route.fulfill({ json: PLANNER(bookings.filter(inRange), unassigned.filter(inRange)) })
  })
  await page.goto('/workshop/intake')
  return () => plannerRange
}

test.describe('AUT-1956: Annahme zeigt Heute erwartet', () => {
  test('WHEN the intake opens THEN today\'s appointments show with time, customer, plate and status', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const range = await open(page, DAY)
    await expect(page.getByRole('heading', { name: /Heute erwartet \(2\)/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: /Heute angenommen \(1\)/ })).toBeVisible()
    const open1 = page.getByRole('button', { name: /Anna Muster/ })
    await expect(open1).toContainText('12:00')
    await expect(open1).toContainText('W-1956A')
    await expect(open1).toContainText('Erwartet')
    await expect(page.getByRole('button', { name: /Clara Verspätet/ })).toContainText('Überfällig')
    await expect(page.getByRole('link', { name: /Bernd Angenommen/ })).toContainText('G-1956B')
    expect(range()).toContain('from=')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1956-intake-today-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN opened on a phone THEN rows fit 375px with 44px targets', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, DAY, { width: 375, height: 800 })
    const row = page.getByRole('button', { name: /Anna Muster/ })
    await expect(row).toBeVisible()
    expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1956-intake-today-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN typing a plate THEN the day list narrows first', async ({ page }, testInfo) => {
    await open(page, DAY)
    await expect(page.getByRole('button', { name: /Anna Muster/ })).toBeVisible()
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
      route.fulfill({ json: { data: { vehicles: [], customers: [] } } }),
    )
    await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('S-1956C')
    await expect(page.getByRole('button', { name: /Clara Verspätet/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Anna Muster/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /Heute erwartet \(1\)/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: /Heute angenommen/ })).toHaveCount(0)
    await testInfo.attach('aut-1956-intake-today-search-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN accepting an open appointment THEN the order moves to intake and the check-in opens', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    const checkIn = {
      id: '51500000-0000-4000-8000-000000001956',
      workshop_order_id: '1001',
      status: 'DRAFT',
      revision: 1,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: [],
      items_left: '',
      key_count: 0,
      warning_lights: [],
      odometer: 88000,
      fuel_level: 60,
      inspection_id: null,
      content_sha256: null,
      completed_at: null,
      pdf_sha256: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    let created: Record<string, unknown> | undefined
    await open(page, DAY)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1001'), (route) =>
      route.fulfill({ json: { id: 'veh-1001', year: 2020, make: 'VW', model: 'Golf', vin: 'WVW1', plate: 'W-1001', customer: { id: 'cus-1001', first_name: 'Anna', last_name: 'Muster', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1001/notices'), (route) => route.fulfill({ json: { data: [] } }))
    await mockEmptyLastOdometer(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
      created = route.request().postDataJSON() as Record<string, unknown>
      return route.fulfill({ status: 201, json: createMockWorkshopOrder({ id: '1001', status: 'INTAKE' }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/1001'), (route) =>
      route.fulfill({ json: createMockWorkshopOrder({ id: '1001', order_number: 'WO-1001', status: 'INTAKE' }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/1001/check-in'), (route) =>
      route.fulfill({ status: route.request().method() === 'POST' ? 201 : 200, json: checkIn }),
    )
    await page.getByRole('button', { name: /Anna Muster/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('88000')
    await dialog.getByLabel('Tankfüllung (%)', { exact: true }).fill('60')
    await dialog.getByRole('button', { name: 'Auftrag anlegen', exact: true }).click()
    await expect(page).toHaveURL(/\/workshop\/orders\/1001\/check-in$/)
    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
    expect(created).toMatchObject({ customerId: 'cus-1001', vehicleId: 'veh-1001' })
    await testInfo.attach('aut-1956-intake-today-click-checkin-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN no appointments exist THEN both sections show an empty text', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, [], undefined, undefined, [], [])
    await expect(page.getByText('Keine offenen Termine.')).toBeVisible()
    await expect(page.getByText('Noch nichts angenommen.')).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut-1956-intake-today-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the planner fails THEN an error message shows', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(NOW)
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill({ status: 500, json: {} }))
    await page.goto('/workshop/intake')
    await expect(page.getByRole('alert').filter({ hasText: 'Termine konnten nicht geladen werden.' })).toBeVisible()
    await testInfo.attach('aut-1956-intake-today-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the member lacks planner access THEN no day list is shown', async ({ page }, testInfo) => {
    await open(page, DAY, { width: 1280, height: 900 }, ['customer.read', 'workshop.order.read'])
    await expect(page.getByRole('heading', { name: 'Annahme', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: /Heute erwartet/ })).toHaveCount(0)
    await testInfo.attach('aut-1956-intake-today-no-planner-access-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an appointment of yesterday is still open THEN it is listed as overdue; an accepted one never', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, [
      ...DAY,
      booking('1004', 'SCHEDULED', -26 * HOUR, 'Dora Gestern', 'G-2626Y'),
      booking('1005', 'INTAKE', -27 * HOUR, 'Erwin Gestern Angenommen', 'G-2626A'),
    ])
    await expect(page.getByRole('heading', { name: /Überfällig \(1\)/ })).toBeVisible()
    const overdue = page.getByRole('button', { name: /Dora Gestern/ })
    await expect(overdue).toContainText('09.12.2026')
    await expect(overdue).toContainText('Überfällig')
    await expect(page.getByText('Erwin Gestern Angenommen')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /Heute erwartet \(2\)/ })).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut2626-intake-overdue-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN another date is picked THEN the list shows the appointments of that day', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, [...DAY, booking('1006', 'SCHEDULED', 48 * HOUR, 'Fritz Übermorgen', 'W-2626F')], { width: 375, height: 800 })
    await expect(page.getByRole('button', { name: /Anna Muster/ })).toBeVisible()
    await page.getByRole('textbox', { name: 'Datum' }).fill('12.12.2026')
    await expect(page.getByRole('button', { name: /Fritz Übermorgen/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Anna Muster/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /^Erwartet \(1\)/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: /Überfällig/ })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach('aut2626-intake-other-day-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    await page.getByRole('button', { name: 'Heute', exact: true }).click()
    await expect(page.getByRole('button', { name: /Anna Muster/ })).toBeVisible()
  })

  test('WHEN an overdue appointment is accepted THEN the dialog is titled "Fahrzeug annehmen"', async ({ page }, testInfo) => {
    await open(page, [booking('1004', 'SCHEDULED', -26 * HOUR, 'Dora Gestern', 'G-2626Y')])
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1004'), (route) =>
      route.fulfill({ json: { id: 'veh-1004', year: 2020, make: 'VW', model: 'Golf', vin: 'WVW1', plate: 'G-2626Y', customer: { id: 'cus-1004', first_name: 'Dora', last_name: 'Gestern', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1004/notices'), (route) => route.fulfill({ json: { data: [] } }))
    await mockEmptyLastOdometer(page)
    const scheduled = createMockWorkshopOrder({ id: '1004', vehicle_id: 'veh-1004', status: 'SCHEDULED', scheduled_start_at: new Date(NOW.getTime() - 26 * HOUR).toISOString() } as never)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ json: { data: [scheduled], meta: { total: 1, page: 1, limit: 50, pageCount: 1 } } }),
    )
    await page.getByRole('button', { name: /Dora Gestern/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Fahrzeug annehmen' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('radio', { name: 'Termin annehmen' })).toBeChecked()
    await testInfo.attach('aut2626-intake-overdue-accept-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN appointments without a bay exist THEN they are expected today or overdue and open "Fahrzeug annehmen"', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, [], { width: 375, height: 800 }, undefined, [
      withoutBay('2001', 2 * HOUR, 'Greta Telefon', 'W-2836T'),
      withoutBay('2002', -26 * HOUR, 'Hans Telefon', 'W-2836Y'),
    ])
    await expect(page.getByRole('heading', { name: /Heute erwartet \(1\)/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Greta Telefon/ })).toContainText('12:00')
    await expect(page.getByRole('heading', { name: /Überfällig \(1\)/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Hans Telefon/ })).toContainText('09.12.2026')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach('aut2836-intake-without-bay-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-2001'), (route) =>
      route.fulfill({ json: { id: 'veh-2001', year: 0, make: 'Skoda', model: 'Octavia', vin: 'WVW1', plate: 'W-2836T', customer: { id: 'cus-2001', first_name: 'Greta', last_name: 'Telefon', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-2001/notices'), (route) => route.fulfill({ json: { data: [] } }))
    await mockEmptyLastOdometer(page)
    const scheduled = createMockWorkshopOrder({ id: '2001', vehicle_id: 'veh-2001', status: 'SCHEDULED', scheduled_start_at: new Date(NOW.getTime() + 2 * HOUR).toISOString() } as never)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ json: { data: [scheduled], meta: { total: 1, page: 1, limit: 50, pageCount: 1 } } }),
    )
    await page.getByRole('button', { name: /Greta Telefon/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Fahrzeug annehmen' })
    await expect(dialog.getByRole('radio', { name: 'Termin annehmen' })).toBeChecked()
    await expect(dialog.getByLabel('Kilometerstand (km)', { exact: true })).toHaveAttribute('aria-required', 'true')
    await testInfo.attach('aut2836-intake-without-bay-accept-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a walk-in is accepted THEN the day list shows it at once (AUT-3923)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const customer = { id: 'cus-3001', first_name: 'Lena', last_name: 'Laufkunde', block_level: 'NONE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' }
    const vehicle = { id: 'veh-3001', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0003001', plate: 'W-3923L', customer }
    const walkIn = taken('3001', -HOUR / 2, 'Lena Laufkunde', 'W-3923L', { checkInOpen: true, loanerCar: true, reportedIssue: 'Bremsen quietschen' })
    const accepted = [...ACCEPTED]
    // Tall enough that the bottom navigation does not cover the rows.
    await open(page, [{ ...DAY[0], reportedIssue: 'Jahresservice', loanerCar: true }], { width: 375, height: 1400 }, undefined, [], accepted)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: { data: { vehicles: [vehicle], customers: [] } } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-3001'), (route) => route.fulfill({ json: vehicle }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-3001/notices'), (route) => route.fulfill({ json: { data: [], open_count: 0 } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-3001'), (route) => route.fulfill({ json: { id: 'cus-3001', phone: null } }))
    await mockEmptyLastOdometer(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
      accepted.push(walkIn)
      return route.fulfill({ status: 201, json: createMockWorkshopOrder({ id: '3001', order_number: 'WO-3001', status: 'INTAKE' }) })
    })
    await expect(page.getByRole('heading', { name: /Heute angenommen \(1\)/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Anna Muster/ })).toContainText('Jahresservice')
    await expect(page.getByRole('button', { name: /Anna Muster/ })).toContainText('Ersatzwagen')

    const search = page.getByPlaceholder('FIN, Kennzeichen, Kunde')
    await search.fill('W-3923L')
    await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('12000')
    await dialog.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
    // Stays on the intake page: the list has to refresh by itself.
    await dialog.getByRole('button', { name: 'Später am Tablet', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await search.fill('')

    await expect(page.getByRole('heading', { name: /Heute angenommen \(2\)/ })).toBeVisible()
    const row = page.getByRole('link', { name: /^\d{2}:\d{2} Lena Laufkunde/ })
    await expect(row).toContainText('Bremsen quietschen')
    await expect(row).toContainText('Ersatzwagen')
    const checkIn = page.getByRole('link', { name: 'Check-in offen: Lena Laufkunde W-3923L' })
    await expect.poll(async () => Math.round((await checkIn.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach('aut3923-intake-walk-in-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    await checkIn.click()
    await expect(page).toHaveURL(/\/workshop\/orders\/3001\/check-in$/)
  })
})
