import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { heightOf } from './utils/height-of'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const pad = (value: number) => String(value).padStart(2, '0')

/** `dd.MM.yyyy`, `yyyy-MM-dd` and an instant at `hour`, `days` before now: never fixed to a calendar date. */
function daysAgo(days: number, hour: number) {
  const date = new Date()
  date.setDate(date.getDate() - days)
  date.setHours(hour, 0, 0, 0)
  const [year, month, day] = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())]
  return { iso: date.toISOString(), day: `${year}-${month}-${day}`, typed: `${day}.${month}.${year}` }
}

const vehicle = {
  id: 'loaner-1',
  siteId: 'site-1',
  vehicleId: 'veh-loaner-1',
  displayName: 'Golf Ersatz',
  status: 'AVAILABLE',
  active: true,
  prepareAfterReturn: false,
  createdAt: daysAgo(100, 9).iso,
  updatedAt: daysAgo(100, 9).iso,
  vehicle: { id: 'veh-loaner-1', make: 'VW', model: 'Golf', year: 2021, plate: 'W-LOAN 1', vin: null },
}

/** Planned until 8 days ago, returned today: late on every day in between. */
const lateBooking = {
  id: 'booking-late',
  loanerVehicleId: 'loaner-1',
  workshopOrderId: null,
  customerId: 'cust-pilot',
  plannedFrom: daysAgo(10, 8).iso,
  plannedTo: daysAgo(8, 17).iso,
  status: 'RETURNED',
  handedOverAt: daysAgo(10, 9).iso,
  returnedAt: daysAgo(0, 0).iso,
  odometerOut: 1000,
  odometerIn: 1500,
  fuelOut: 80,
  fuelIn: 80,
  damageNotesOut: null,
  damageNotesIn: null,
  createdAt: daysAgo(11, 9).iso,
  updatedAt: daysAgo(0, 0).iso,
  customer: {
    id: 'cust-pilot',
    firstName: 'Pilot',
    lastName: 'Customer',
    companyName: null,
    phone: '+43 664 1234567',
    addressStreet: 'Hauptstraße 12',
    addressZip: '1010',
    addressCity: 'Wien',
    addressCountry: 'AT',
  },
  loanerVehicle: { id: 'loaner-1', displayName: 'Golf Ersatz', siteId: 'site-1', vehicle: vehicle.vehicle },
}

async function json(page: Page, path: string, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function setup(page: Page, bookings: unknown[], listStatus = 200) {
  await mockScopeContextHandshake(page)
  await json(page, '/api/me/sites', [])
  await json(page, '/api/saved-views', { data: [] })
  await json(page, '/api/workshop/loaner-vehicles', { data: [vehicle] })
  await json(page, '/api/workshop/loaner-bookings/overdue', { data: [] })
  await json(page, '/api/workshop/loaner-bookings/not-picked-up', { data: [] })
  await json(page, '/api/workshop/loaner-fees', { data: [] })
  await json(page, '/api/workshop/loaner-bookings/booking-late', lateBooking)
  await json(page, '/api/workshop/loaner-bookings', { data: bookings }, listStatus)
}

const whoHadUrl = (day: string) => `/workshop/loaner-vehicles/who-had?vehicle=loaner-1&date=${day}&time=14:00`

async function attach(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe('Who had the loaner (AUT-3984)', () => {
  test('finds the late customer with address, real times and protocol from the loaner page', async ({ page }) => {
    const problems = trackErrors(page)
    await setup(page, [lateBooking])
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')

    await expect(page.getByTestId('loaner-actual-times').first()).toContainText('Übergeben:')
    await expect(page.getByTestId('loaner-actual-times').first()).toContainText('Zurück:')
    await expect(page.getByText('Geplant:').first()).toBeVisible()
    await attach(page, 'loaner-card-actual-times-de-1280')

    await page.getByRole('button', { name: 'Wer hatte den Wagen?' }).click()
    await expect(page).toHaveURL(/\/who-had\?vehicle=loaner-1/)
    const searched = daysAgo(5, 14)
    await page.getByLabel('Datum').fill(searched.typed)
    await page.getByLabel('Uhrzeit').fill('14:00')
    const request = page.waitForRequest((candidate) => candidate.url().includes('/loaner-bookings?'))
    await page.getByRole('button', { name: 'Suchen' }).click()

    const params = new URL((await request).url()).searchParams
    expect(params.get('loanerVehicleId')).toBe('loaner-1')
    expect(params.get('status')).toBe('HANDED_OVER,RETURNED')
    expect(params.get('to')).toBe(params.get('from'))
    // The typed time is the time the answer shows, although the test browser runs in another zone.
    await expect(page.getByRole('heading', { level: 2, name: `${searched.typed}, 14:00` })).toBeVisible()
    const answer = page.getByTestId('loaner-who-had-answer')
    await expect(answer).toContainText('Pilot Customer')
    await expect(answer).toContainText('Hauptstraße 12, 1010 Wien')
    await expect(answer.getByTestId('loaner-actual-times')).toContainText('Zurück:')
    await expect(answer.getByRole('link', { name: 'Protokoll öffnen' })).toHaveAttribute(
      'href',
      '/workshop/loaner-bookings/booking-late/print',
    )
    expect(problems).toEqual([])
    await attach(page, 'loaner-who-had-hit-de-1280')

    await page.emulateMedia({ media: 'print' })
    await expect(page.getByRole('button', { name: 'Suchen' })).toBeHidden()
    await expect(answer).toBeVisible()
    await attach(page, 'loaner-who-had-print-de')
  })

  test('says clearly that the car was not on loan, at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackErrors(page)
    await setup(page, [])
    await page.goto(whoHadUrl(daysAgo(30, 14).day))

    await expect(page.getByText('Der Wagen war nicht verliehen.')).toBeVisible()
    for (const name of ['Suchen', 'Antwort drucken', 'Verlauf als CSV']) {
      await expect.poll(heightOf(page.getByRole('button', { name }))).toBeGreaterThanOrEqual(44)
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
    await attach(page, 'loaner-who-had-not-lent-de-375')
  })

  test('never says "not on loan" for a car the active site does not have', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setup(page, [])
    await page.goto(whoHadUrl(daysAgo(5, 14).day).replace('loaner-1', 'loaner-other-site'))

    await expect(page.getByRole('alert')).toHaveText('Wagen gehört nicht zu diesem Standort.')
    await expect(page.getByText('Der Wagen war nicht verliehen.')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Antwort drucken' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Suchen' })).toBeDisabled()
    await attach(page, 'loaner-who-had-unknown-car-de-375')
  })

  test('says why the search is disabled while fields are missing or the time is in the future', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setup(page, [])
    await page.goto('/workshop/loaner-vehicles/who-had')

    await expect(page.getByRole('button', { name: 'Suchen' })).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toHaveText('Wagen, Datum und Uhrzeit wählen')
    await attach(page, 'loaner-who-had-missing-de-375')

    await page.goto(whoHadUrl(daysAgo(-2, 14).day))
    await expect(page.getByTestId('disabled-reason')).toHaveText('Zeitpunkt liegt in der Zukunft')
    await expect(page.getByText('Der Wagen war nicht verliehen.')).toHaveCount(0)
    await attach(page, 'loaner-who-had-future-de-375')
  })

  test('a failed search never claims the car was not on loan', async ({ page }) => {
    await setup(page, [], 500)
    await page.goto(whoHadUrl(daysAgo(5, 14).day))

    await expect(page.getByRole('alert').filter({ hasText: 'Abfrage fehlgeschlagen.' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('Der Wagen war nicht verliehen.')).toHaveCount(0)
    await attach(page, 'loaner-who-had-error-de-1280')
  })

  test('exports the loan history of the vehicle as CSV', async ({ page }) => {
    await setup(page, [lateBooking])
    await page.goto('/workshop/loaner-vehicles/who-had?vehicle=loaner-1')

    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Verlauf als CSV' }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe('leihverlauf-W-LOAN-1.csv')
    const content = await readFile(await file.path(), 'utf8')
    expect(content).toContain('Kennzeichen;Kunde;Geplant von')
    expect(content).toContain('W-LOAN 1;Pilot Customer;')
    await attach(page, 'loaner-who-had-csv-de-1280')
  })
})
