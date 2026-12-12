import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deHr from '../../../locales/de/hr.json' with { type: 'json' }

/** AUT-2267: the shared Textarea stays usable at 375px and 1280px; long text scrolls inside the field. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const YEAR = new Date().getUTCFullYear()

async function mockApis(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: EMPLOYEE_ID, name: 'Lukas Hofer', role: 'MECHANIC', annualLeaveMinutes: 12000 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12000,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: YEAR, allowanceMinutes: 12000, carryoverMinutes: 0, remainingMinutes: 12000, bookings: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/preview'), (route) =>
    route.fulfill(json({ message: 'n/a' }, 404)),
  )
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Shared textarea ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('accepts input and long text scrolls inside the field', async ({ page }, testInfo) => {
      await mockApis(page)
      await new AutoCorePage(page, '').navigate('/mechanic/leave')
      await page.getByRole('button', { name: deHr.leave.mechanic.book }).click()

      const note = page.getByPlaceholder(deHr.leave.bookingSheet.notePlaceholder)
      await expect(note).toBeVisible()
      await note.fill('Kurze Notiz')
      await expect(note).toHaveValue('Kurze Notiz')
      expect((await note.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)

      const long = Array.from({ length: 40 }, (_, i) => `Zeile ${i + 1}`).join('\n')
      await note.fill(long)
      await expect(note).toHaveValue(long)
      const metrics = await note.evaluate((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }))
      expect(metrics.scroll).toBeGreaterThan(metrics.client)
      await note.evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      expect(await note.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      await testInfo.attach(`shared-textarea-long-text-scrolls-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
