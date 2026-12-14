import { test, expect, type Page } from '@playwright/test'
import { mockLeaveApprovalDefaults } from './fixtures/hr-leave'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1437: the team calendar shows the remaining leave in days under each employee name, from one request. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-12-14T09:00:00+01:00')

/** Console errors, uncaught errors, failed requests and 4xx/5xx responses of the flow. */
function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function mockHr(page: Page, averageWorkdayMinutes?: number) {
  await page.clock.setFixedTime(NOW)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), (route) =>
    route.fulfill(json({ current: null, history: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        averageWorkdayMinutes,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await mockLeaveApprovalDefaults(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', isActive: true, averageWorkdayMinutes, remainingLeaveMinutes: 2160, leaveBalanceYear: 2026 }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [] })))
}


for (const width of [1280, 375]) {
  test(`AUT-1437: WHEN an admin opens the team calendar THEN each employee shows the remaining leave in days (${width}px)`, async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const employeeRequests: string[] = []
    page.on('request', (request) => {
      if (/\/api\/employees(\?|$)/.test(request.url())) employeeRequests.push(request.url())
    })
    await page.setViewportSize({ width, height: 812 })
    await mockHr(page, 480)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const rest = page.getByTestId(`leave-rest-${ME_ID}`)
    await expect(rest).toHaveText('Rest 2026: ≈ 4,5 Tage')
    await expect(rest).toHaveAttribute('title', 'Rest 2026: 2160 Min.')
    expect(employeeRequests, 'one employee request serves the whole team').toHaveLength(1)
    const grid = page.getByTestId(width < 1024 ? 'team-leave-week-view' : 'team-leave-month-grid')
    await testInfo.attach(`hr-leave-team-rest-de-${width}`, { body: await grid.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('AUT-1437: WHEN the workday length is unknown THEN the remaining leave shows in minutes, not a guessed number of days', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await mockHr(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await expect(page.getByTestId(`leave-rest-${ME_ID}`)).toHaveText('Rest 2026: 2160 Min.')
  await testInfo.attach('hr-leave-team-rest-minutes-de-1280', { body: await page.getByTestId('team-leave-month-grid').screenshot(), contentType: 'image/png' })
})
