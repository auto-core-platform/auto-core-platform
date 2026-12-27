import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockFinanceSettings } from './utils/mock-factories'

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const hours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isClosed: weekday === 7,
  openTime: '07:30',
  closeTime: '17:00',
  breakStart: null,
  breakEnd: null,
}))

async function mockPage(page: Page, holidays: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(json(createMockFinanceSettings())),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) =>
    route.fulfill(json({ data: holidays })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(
      json({ timezone: 'Europe/Vienna', slotMinutes: 30, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: hours }),
    ),
  )
}

const holiday = (id: string, name: string, observedOn: string, source: 'IMPORTED' | 'MANUAL') => ({
  id,
  name,
  observedOn,
  repeatsAnnually: false,
  isClosed: true,
  openTime: null,
  closeTime: null,
  source,
})

test.describe('AUT-2157 Feiertage: Quelle und Abdeckung', () => {
  for (const width of [1280, 375]) {
    test(`WHEN holidays are listed THEN sources are translated and the coverage date is shown (${width}px)`, async ({ page }, testInfo) => {
      // Fixed clock: the list starts at the next holiday, so both dates must lie after "today".
      await page.clock.setFixedTime(new Date('2026-06-01T08:00:00.000Z'))
      await mockPage(page, [
        holiday('1', 'Neujahr', '2027-01-01', 'IMPORTED'),
        holiday('2', 'Betriebsurlaub', '2026-08-14', 'MANUAL'),
      ])
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/settings/hours')

      await expect(page.getByTestId('holidays-covered-until')).toContainText('31.12.2027')
      await expect(page.getByText('Importiert (AT)').first()).toBeVisible()
      await expect(page.getByText('Manuell').first()).toBeVisible()
      await expect(page.getByText('IMPORTED')).toHaveCount(0)
      await page.getByTestId('holidays-covered-until').scrollIntoViewIfNeeded()
      await testInfo.attach(`holidays-source-translated-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN no holidays exist THEN the empty state offers the import', async ({ page }, testInfo) => {
    await mockPage(page, [])
    await page.setViewportSize({ width: 375, height: 900 })
    await page.goto('/settings/hours')

    const empty = page.getByText('Keine Feiertage hinterlegt.')
    await expect(empty).toBeVisible()
    const button = page.getByRole('button', { name: 'Gesetzliche Feiertage importieren' })
    await expect(button).toHaveCount(1)
    await button.scrollIntoViewIfNeeded()
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
    await testInfo.attach('holidays-empty-import-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-3436 Feiertage nach Landwechsel', () => {
  test('WHEN the country is changed, saved and imported THEN the list shows only that country and own days', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-06-01T08:00:00.000Z'))
    const own = holiday('1', 'Betriebsurlaub', '2026-08-14', 'MANUAL')
    let country = 'AT'
    const holidays = [own, holiday('2', 'Nationalfeiertag', '2026-10-26', 'IMPORTED')]
    await mockPage(page, holidays)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/impact'), (route) =>
      route.fulfill(json({ total: 0, conflicts: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) => {
      if (route.request().method() !== 'GET') country = 'DE'
      return route.fulfill(
        json({ timezone: 'Europe/Vienna', slotMinutes: 30, holidayCountryIso: country, holidaySubdivisionCode: null, openingHours: hours }),
      )
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/import'), (route) => {
      holidays.splice(1, 1, holiday('3', 'Tag der Deutschen Einheit', '2026-10-03', 'IMPORTED'))
      return route.fulfill(
        json({ imported: 1, removed: 1, skipped: 0, yearFrom: 2026, yearTo: 2027, recalculatedLeaves: 0, refundedMinutes: 0, skippedLeaves: 0 }),
      )
    })
    await page.setViewportSize({ width: 375, height: 900 })
    await page.goto('/settings/hours')

    const importButton = page.getByRole('button', { name: 'Gesetzliche Feiertage importieren' })
    await page.getByLabel('Feiertagsland').click()
    await page.getByRole('option', { name: 'Deutschland' }).click()
    await expect(importButton).toBeDisabled()
    await expect(page.getByText('Erst Land und Region speichern')).toBeVisible()

    await page.getByRole('button', { name: 'Zeiten speichern' }).click()
    await expect(importButton).toBeEnabled()
    await importButton.click()

    await expect(page.getByText('1 neu, 1 entfernt, 0 übersprungen')).toBeVisible()
    await expect(page.getByText('Tag der Deutschen Einheit')).toBeVisible()
    await expect(page.getByText('Nationalfeiertag')).toHaveCount(0)
    await expect(page.getByText('Betriebsurlaub')).toBeVisible()
    await page.getByText('Tag der Deutschen Einheit').scrollIntoViewIfNeeded()
    await testInfo.attach('holidays-country-change-reimport-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
