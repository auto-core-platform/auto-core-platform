import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-3434: editing holidays or rest days and copying them says how many vacation bookings changed. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const settings = {
  timezone: 'Europe/Vienna',
  slotMinutes: 30,
  holidayCountryIso: 'AT',
  holidaySubdivisionCode: null,
  openingHours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '17:00' })),
}

// Next year, so the row is always listed as upcoming and never asks to confirm a past date.
const holiday = {
  id: 'holiday-1',
  name: 'Betriebsausflug',
  observedOn: `${new Date().getUTCFullYear() + 1}-03-10`,
  repeatsAnnually: false,
  isClosed: true,
  openTime: null,
  closeTime: null,
  source: 'MANUAL',
}

const recalc = (recalculatedLeaves: number) => ({ recalculatedLeaves, refundedMinutes: 0, skippedLeaves: 0 })

async function mockHours(page: Page, changed: number) {
  const sites = [
    { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' },
    { id: 'site-2', code: 'GRZ', name: 'Graz', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' },
  ]
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json(sites)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(json(route.request().method() === 'PUT' ? { ...settings, leaveRecalc: recalc(changed) } : settings)),
  )
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [holiday] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/impact'), (route) =>
    route.fulfill(json({ total: 0, conflicts: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/holiday-1'), (route) =>
    route.fulfill(json({ ...holiday, leaveRecalc: recalc(changed) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/copy-from-site'), (route) =>
    route.fulfill(json({ copied: 2, skipped: 0, ...recalc(changed) })),
  )
}

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function openHours(page: Page, changed: number) {
  await mockHours(page, changed)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 375, height: 812 })
  await new AutoCorePage(page, '').navigate('/settings/hours')
}

async function saveEditedHoliday(page: Page) {
  await page.getByText('Betriebsausflug').first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern', exact: true }).click()
  await expect(page.getByText('Feiertag aktualisiert')).toBeVisible()
}

async function attachToast(page: Page, testInfo: TestInfo, name: string, message: string) {
  // toBeVisible() also passes for a toast covered by another one: the message must be in the front toast.
  const front = page.locator('[data-sonner-toast][data-front="true"]')
  await expect(front).toContainText(message)
  await expect(front).toHaveCSS('opacity', '1')
  await testInfo.attach(name, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
}

test.describe('Feiertag ändern: Urlaub neu berechnet (AUT-3434)', () => {
  test('edited holiday names the number of changed bookings', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openHours(page, 2)

    await saveEditedHoliday(page)

    await attachToast(page, testInfo, 'holiday-edit-leave-recalculated-de-375', '2 Urlaubsbuchungen neu berechnet')
    expect(errors).toEqual([])
  })

  test('edited holiday without changed bookings shows no recalculation toast', async ({ page }) => {
    await openHours(page, 0)

    await saveEditedHoliday(page)

    await expect(page.getByText('neu berechnet')).toHaveCount(0)
  })

  test('copying holidays from a site names the number of changed bookings', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openHours(page, 3)

    await page.getByRole('button', { name: 'Von Standort übernehmen' }).last().click()
    await page.getByRole('combobox', { name: 'Quell-Standort' }).click()
    await page.getByRole('option', { name: 'Graz' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Übernehmen', exact: true }).click()

    await attachToast(page, testInfo, 'holiday-copy-leave-recalculated-de-375', '3 Urlaubsbuchungen neu berechnet')
    expect(errors).toEqual([])
  })

  test('saving a new rest day names the number of changed bookings', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openHours(page, 1)

    await page.getByRole('checkbox', { name: /Mittwoch/ }).check()
    await page.getByRole('button', { name: 'Zeiten speichern' }).click()

    await attachToast(page, testInfo, 'rest-day-leave-recalculated-de-375', '1 Urlaubsbuchung neu berechnet')
    expect(errors).toEqual([])
  })
})
