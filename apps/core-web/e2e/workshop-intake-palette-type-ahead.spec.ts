import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/** AUT-2652: Ctrl+K on /workshop/intake keeps every typed character; the page search field never receives them. */
const PALETTE = 'Teile, Kunden, Fahrzeuge, Aufträge…'
const PAGE_FIELD = 'FIN, Kennzeichen, Kunde'
const QUERY = 'QA24-R18'

async function openIntake(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill({ json: { timezone: 'Europe/Vienna' } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) =>
    route.fulfill({
      json: { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
    route.fulfill({ json: { data: { vehicles: [], customers: [] } } }),
  )
  // Hold the lazy palette chunk back so the keys arrive before its input exists.
  await page.route(/GlobalSearch/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue()
  })
  await page.goto('/workshop/intake')
  await expect(page.getByPlaceholder(PAGE_FIELD)).toBeFocused()
}

for (const width of [1280, 375]) {
  test.describe(`AUT-2652 at ${width}px`, () => {
    test(`WHEN Ctrl+K and immediate typing on the intake THEN the palette holds the whole text and the page field stays empty`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openIntake(page, width)
      await page.keyboard.press('ControlOrMeta+k')
      await page.keyboard.type(QUERY)
      const input = page.getByPlaceholder(PALETTE)
      await expect(input).toBeVisible({ timeout: 15_000 })
      await expect(input).toHaveValue(QUERY)
      await expect(page.getByPlaceholder(PAGE_FIELD)).toHaveValue('')
      expect(errors).toEqual([])
      await testInfo.attach(`aut-2652-intake-palette-text-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN the palette closes THEN focus returns to the page field and it still works`, async ({ page }, testInfo) => {
      await openIntake(page, width)
      await page.keyboard.press('ControlOrMeta+k')
      await page.keyboard.type('ab')
      await expect(page.getByPlaceholder(PALETTE)).toHaveValue('ab', { timeout: 15_000 })
      await page.keyboard.press('Escape')
      await expect(page.getByPlaceholder(PALETTE)).toHaveCount(0)
      const field = page.getByPlaceholder(PAGE_FIELD)
      await expect(field).toBeFocused()
      await page.keyboard.type('W-1')
      await expect(field).toHaveValue('W-1')
      await testInfo.attach(`aut-2652-intake-focus-restored-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN typing into the page field without Ctrl+K THEN the text stays there and no palette opens`, async ({ page }, testInfo) => {
      await openIntake(page, width)
      await page.keyboard.type(QUERY)
      await expect(page.getByPlaceholder(PAGE_FIELD)).toHaveValue(QUERY)
      await expect(page.getByPlaceholder(PALETTE)).toHaveCount(0)
      await testInfo.attach(`aut-2652-intake-field-typing-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
