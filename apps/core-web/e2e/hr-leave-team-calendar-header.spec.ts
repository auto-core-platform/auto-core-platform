import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1422: the team calendar header shows weekday + day, marks weekends, holidays and today; cell labels use a long date. */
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

/** Scrolls the grid so that the day column sits just right of the sticky employee column (or at the end). */
async function scrollDayIntoView(page: Page, date: string) {
  await page.getByTestId('team-leave-month-grid').evaluate((container, headTestId) => {
    const head = container.querySelector(`[data-testid="${headTestId}"]`)!
    const sticky = container.firstElementChild!.firstElementChild!
    container.scrollLeft += head.getBoundingClientRect().left - container.getBoundingClientRect().left - sticky.getBoundingClientRect().width - 60
  }, `leave-head-${date}`)
}

async function mockHr(page: Page, holidays: unknown[]) {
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
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: holidays })))
}

const christtag = { id: 'h-1', name: 'Christtag', observedOn: '2026-12-25', repeatsAnnually: false, isClosed: true, source: 'IMPORTED' }

for (const width of [1280, 375]) {
  test(`AUT-1422: WHEN the team calendar shows December 2026 THEN weekdays, weekends, holiday and today are marked (${width}px)`, async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await mockHr(page, [christtag])
    await new AutoCorePage(page, '').navigate('/hr/leave')

    // Below lg the calendar is a one-week view (AUT-1431); its header carries the same markers.
    const compact = width < 1024
    const grid = page.getByTestId(compact ? 'team-leave-week-view' : 'team-leave-month-grid')
    await expect(page.getByTestId('leave-head-2026-12-14')).toContainText('Mo')
    await expect(page.getByTestId('leave-head-2026-12-14')).toHaveAttribute('data-today', 'true')
    await expect(page.getByTestId(`leave-cell-${ME_ID}-2026-12-14`)).toHaveAccessibleName(
      'Urlaub buchen für Werner Leiter am Montag, 14. Dezember 2026',
    )
    expect((await page.getByTestId(`leave-cell-${ME_ID}-2026-12-15`).boundingBox())!.height).toBeGreaterThanOrEqual(40)
    if (compact) {
      await expect(page.getByTestId('leave-head-2026-12-19')).toContainText('Sa')
      await expect(page.getByTestId('leave-head-2026-12-19')).toHaveAttribute('data-off', 'true')
      await expect(page.getByTestId('leave-head-2026-12-15')).not.toHaveAttribute('data-off', 'true')
      await testInfo.attach(`hr-leave-team-calendar-header-de-${width}`, { body: await grid.screenshot(), contentType: 'image/png' })
      await page.getByRole('button', { name: 'Nächste Woche' }).click()
      await expect(page.getByTestId('leave-head-2026-12-25')).toHaveAttribute('title', 'Christtag')
      await expect(page.getByTestId('leave-head-2026-12-25')).toHaveAttribute('data-off', 'true')
      await testInfo.attach(`hr-leave-team-calendar-header-holiday-de-${width}`, { body: await grid.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
      return
    }
    await expect(page.getByTestId('leave-head-2026-12-12')).toContainText('Sa')
    await expect(page.getByTestId('leave-head-2026-12-12')).toHaveAttribute('data-off', 'true')
    await expect(page.getByTestId('leave-head-2026-12-15')).not.toHaveAttribute('data-off', 'true')
    await expect(page.getByTestId('leave-head-2026-12-25')).toHaveAttribute('title', 'Christtag')
    await scrollDayIntoView(page, '2026-12-14')
    const stickyRight = (await grid.locator('> div > div').first().boundingBox())!.x + (await grid.locator('> div > div').first().boundingBox())!.width
    expect((await page.getByTestId('leave-head-2026-12-14').boundingBox())!.x, 'today column right of the sticky column').toBeGreaterThanOrEqual(stickyRight)
    await testInfo.attach(`hr-leave-team-calendar-header-de-${width}`, { body: await grid.screenshot(), contentType: 'image/png' })
    await scrollDayIntoView(page, '2026-12-25')
    await expect(page.getByTestId('leave-head-2026-12-25')).toBeInViewport({ ratio: 1 })
    await testInfo.attach(`hr-leave-team-calendar-header-holiday-de-${width}`, { body: await grid.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('AUT-1422: WHEN no holidays exist THEN weekends are still marked and no tooltip is set', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await mockHr(page, [])
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await expect(page.getByTestId('leave-head-2026-12-13')).toHaveAttribute('data-off', 'true')
  await expect(page.getByTestId('leave-head-2026-12-25')).not.toHaveAttribute('data-off', 'true')
  await expect(page.getByTestId('leave-head-2026-12-25')).not.toHaveAttribute('title')
  await scrollDayIntoView(page, '2026-12-25')
  await testInfo.attach('hr-leave-team-calendar-header-no-holidays-de-1280', { body: await page.getByTestId('team-leave-month-grid').screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
