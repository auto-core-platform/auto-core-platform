import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deHr from '../../../locales/de/hr.json' with { type: 'json' }
import { DE_SHELL } from './helpers/de-shell'
import { ME_ID, isoDaysFromNow, json, mockHrLeave, trackErrors, viennaYear } from './fixtures/hr-leave'

/** AUT-2388: ACCOUNTING opens /hr/leave without any 403 (no employee list, no work schedule request). */
async function open(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
  await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '' }, 'own')
  const forbidden: string[] = []
  const deny = (route: import('./fixtures/test').Route) => {
    forbidden.push(route.request().url())
    return route.fulfill({ ...json({ message: 'Missing permission for this operation.' }), status: 403 })
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), deny)
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), deny)
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await expect(page.locator('section[aria-labelledby=my-leave-heading]')).toContainText(
    isoDaysFromNow(14).split('-').reverse().join('.'),
  )
  return { errors, forbidden }
}

for (const width of [375, 1280]) {
  test(`AUT-2388: WHEN ACCOUNTING opens /hr/leave THEN own leave shows and no request is forbidden (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const { errors, forbidden } = await open(page)
    await expect(page.getByRole('button', { name: deHr.leave.bookLeave })).toBeVisible()
    await expect(page.getByText(new RegExp(`^Rest ${viennaYear()}:`))).toBeVisible()
    await testInfo.attach(`hr-leave-accounting-no-403-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(forbidden).toEqual([])
    expect(errors).toEqual([])
  })
}

test('AUT-3019: WHEN ACCOUNTING clicks Personal in the menu THEN the time clock opens without a forbidden request', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
  await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '' }, 'own')
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  // AUT-3021: the time clock also loads the own past days.
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance/events'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance/day-totals'), (route) => route.fulfill(json([])))
  const forbidden: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => {
    forbidden.push(route.request().url())
    return route.fulfill({ ...json({ message: 'Missing permission for this operation.' }), status: 403 })
  })
  const errors = trackErrors(page)

  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.locator('[data-sidebar="trigger"]').click()
  await page.getByRole('link', { name: DE_SHELL.modules.hr, exact: true }).click()

  await expect(page).toHaveURL(/\/hr\/clock$/)
  await expect(page.getByRole('button', { name: deHr.punchBar.clockIn })).toBeDisabled()
  await expect(page.getByText(deHr.punchBar.noPunchPermission)).toBeVisible()
  await expect(page.getByText(deHr.clock.myTimes.empty)).toBeVisible()
  await expect(page.getByRole('link', { name: deHr.layout.tabs.employees })).toHaveCount(0)
  await testInfo.attach('hr-clock-accounting-from-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(forbidden).toEqual([])
  expect(errors).toEqual([])
})
