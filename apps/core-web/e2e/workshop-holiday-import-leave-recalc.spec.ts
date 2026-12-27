import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-2393: the holiday import tells the workshop lead how many vacation bookings were re-charged. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const settings = {
  timezone: 'Europe/Vienna',
  slotMinutes: 30,
  holidayCountryIso: 'AT',
  holidaySubdivisionCode: null,
  openingHours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '17:00' })),
}

async function mockHours(page: Page, importResult: Record<string, number>) {
  const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) => route.fulfill(json(settings)))
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/import'), (route) =>
    route.fulfill({ ...json({ imported: 26, removed: 0, skipped: 0, yearFrom: 2026, yearTo: 2027, ...importResult }), status: 201 }),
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

test.describe('Feiertagsimport: Urlaub neu berechnet (AUT-2393)', () => {
  for (const width of [375]) {
    test(`shows the count of re-charged bookings at ${width}px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await mockHours(page, { recalculatedLeaves: 1, refundedMinutes: 1020, skippedLeaves: 0 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, '').navigate('/settings/hours')

      await page.getByRole('button', { name: 'Gesetzliche Feiertage importieren' }).first().click()

      const toast = page.getByText('1 Urlaubsbuchung neu berechnet, 17 Std. zurückgebucht')
      await expect(toast).toBeVisible()
      await expect(page.locator('[data-sonner-toast][data-mounted="true"]').first()).toHaveCSS('opacity', '1')
      await testInfo.attach(`holiday-import-leave-recalculated-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('shows no recalculation toast when no booking changed', async ({ page }, testInfo) => {
    await mockHours(page, { recalculatedLeaves: 0, refundedMinutes: 0, skippedLeaves: 0 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, '').navigate('/settings/hours')

    await page.getByRole('button', { name: 'Gesetzliche Feiertage importieren' }).first().click()

    await expect(page.getByText('26 neu, 0 entfernt, 0 übersprungen')).toBeVisible()
    await expect(page.getByText('neu berechnet')).toHaveCount(0)
    await expect(page.locator('[data-sonner-toast][data-mounted="true"]').first()).toHaveCSS('opacity', '1')
    await testInfo.attach('holiday-import-no-recalc-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })
})
