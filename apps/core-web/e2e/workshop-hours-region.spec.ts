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

type SavedBody = { holidayCountryIso: string; holidaySubdivisionCode: string | null }

async function mockSettings(page: Page, saved: SavedBody[], rejectWith?: { code: string; field: string }) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(json(createMockFinanceSettings())),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/impact'), (route) =>
    route.fulfill(json({ total: 0, conflicts: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), async (route) => {
    const method = route.request().method()
    if (method === 'PUT' || method === 'PATCH') {
      const body = route.request().postDataJSON() as SavedBody
      saved.push(body)
      if (rejectWith) {
        await route.fulfill(json({ statusCode: 400, message: 'invalid', ...rejectWith }, 400))
        return
      }
    }
    await route.fulfill(
      json({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: hours,
      }),
    )
  })
}

test.describe('AUT-2159 Feiertagsland und Region als Auswahl', () => {
  for (const width of [1280, 375]) {
    test(`WHEN Wien is chosen for Österreich THEN AT-9 is saved (${width}px)`, async ({ page }, testInfo) => {
      const saved: SavedBody[] = []
      await mockSettings(page, saved)
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/settings/hours')

      await expect(page.getByLabel('Feiertagsland')).toContainText('Österreich')
      await page.getByLabel('Bundesland (Feiertage)').click()
      await expect(page.getByRole('option', { name: 'Bayern' })).toHaveCount(0)
      await page.getByRole('option', { name: 'Wien' }).click()
      await expect(page.getByLabel('Bundesland (Feiertage)')).toContainText('Wien')
      await testInfo.attach(`hours-region-wien-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Zeiten speichern' }).click()
      await expect.poll(() => saved.length).toBe(1)
      expect(saved[0]).toMatchObject({ holidayCountryIso: 'AT', holidaySubdivisionCode: 'AT-9' })
    })
  }

  test('WHEN the country changes to Deutschland THEN the region is reset and offers only German states', async ({ page }, testInfo) => {
    const saved: SavedBody[] = []
    await mockSettings(page, saved)
    await page.goto('/settings/hours')
    await page.getByLabel('Bundesland (Feiertage)').click()
    await page.getByRole('option', { name: 'Wien' }).click()
    await page.getByLabel('Feiertagsland').click()
    await page.getByRole('option', { name: 'Deutschland' }).click()
    await expect(page.getByLabel('Bundesland (Feiertage)')).toContainText('Keines')
    await page.getByLabel('Bundesland (Feiertage)').click()
    await expect(page.getByRole('option', { name: 'Bayern' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Wien' })).toHaveCount(0)
    await testInfo.attach('hours-region-de-states-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the backend rejects the region THEN an error message is shown and nothing is claimed saved', async ({ page }, testInfo) => {
    const saved: SavedBody[] = []
    await mockSettings(page, saved, { code: 'WORKSHOP_HOLIDAY_REGION_INVALID', field: 'holidaySubdivisionCode' })
    await page.goto('/settings/hours')
    await page.getByRole('button', { name: 'Zeiten speichern' }).click()
    const toast = page.locator('[data-sonner-toast]', { hasText: 'Region des gewählten Landes' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
    await testInfo.attach('hours-region-rejected-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
