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
