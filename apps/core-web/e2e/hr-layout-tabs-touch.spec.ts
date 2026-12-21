import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { watchForErrors } from './utils/hr-employee-mocks'

/**
 * AUT-2400: the HR section tabs (Mitarbeiter / Zeiterfassung / Urlaub) are at least 44px high on a touch
 * tablet and keep their compact desktop height with a mouse.
 */
const ZONE = 'Europe/Vienna'
const ME_ID = '11111111-1111-4111-8111-111111111111'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const emptyDay = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false }
const clock = { timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], summary: emptyDay }

async function mockHr(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { id: ME_ID, name: 'Thomas Brunner', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) => route.fulfill(json(clock)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/day-totals/, (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/attendance'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => route.fulfill(json(emptyDay)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: ME_ID, name: 'Thomas Brunner', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
}

const tabHeights = async (page: Page) => {
  const links = page.locator('nav[aria-label]').filter({ hasText: 'Zeiterfassung' }).getByRole('link')
  await expect(links).toHaveCount(3)
  return Promise.all([0, 1, 2].map(async (i) => (await links.nth(i).boundingBox())!.height))
}

test.describe('HR tabs touch (AUT-2400)', () => {
  test.describe('tablet touch', () => {
    test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } })

    test('WHEN /hr/clock is open on a touch tablet THEN all three tabs are at least 44px high', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockHr(page)
      await new AutoCorePage(page, '').navigate('/hr/clock')
      const heights = await tabHeights(page)
      for (const h of heights) expect(h).toBeGreaterThanOrEqual(44)
      await testInfo.attach('hr-tabs-touch-de-768', { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })

  test.describe('desktop mouse', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    test('WHEN /hr/clock is open with a mouse THEN the tabs keep the compact desktop height', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockHr(page)
      await new AutoCorePage(page, '').navigate('/hr/clock')
      const heights = await tabHeights(page)
      for (const h of heights) expect(h).toBeLessThan(44)
      await testInfo.attach('hr-tabs-desktop-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })
})
