import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1422: the team calendar header shows weekday + day, marks weekends, holidays and today; cell labels use a long date. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-12-14T09:00:00+01:00')

async function mockHr(page: Page, holidays: unknown[]) {
  await page.clock.setFixedTime(NOW)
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
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize({ width, height: 812 })
    await mockHr(page, [christtag])
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const grid = page.getByTestId('team-leave-month-grid')
    await expect(page.getByTestId('leave-head-2026-12-14')).toContainText('Mo')
    await expect(page.getByTestId('leave-head-2026-12-14')).toHaveAttribute('data-today', 'true')
    await expect(page.getByTestId('leave-head-2026-12-12')).toContainText('Sa')
    await expect(page.getByTestId('leave-head-2026-12-12')).toHaveAttribute('data-off', 'true')
    await expect(page.getByTestId('leave-head-2026-12-15')).not.toHaveAttribute('data-off', 'true')
    await expect(page.getByTestId('leave-head-2026-12-25')).toHaveAttribute('title', 'Christtag')
    await expect(page.getByTestId(`leave-cell-${ME_ID}-2026-12-14`)).toHaveAccessibleName(
      'Urlaub buchen für Werner Leiter am Montag, 14. Dezember 2026',
    )
    expect((await page.getByTestId(`leave-cell-${ME_ID}-2026-12-15`).boundingBox())!.height).toBeGreaterThanOrEqual(40)
    await page.getByTestId('leave-head-2026-12-14').scrollIntoViewIfNeeded()
    await testInfo.attach(`hr-leave-team-calendar-header-de-${width}`, { body: await grid.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('AUT-1422: WHEN no holidays exist THEN weekends are still marked and no tooltip is set', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await mockHr(page, [])
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await expect(page.getByTestId('leave-head-2026-12-13')).toHaveAttribute('data-off', 'true')
  await expect(page.getByTestId('leave-head-2026-12-25')).not.toHaveAttribute('data-off', 'true')
  await expect(page.getByTestId('leave-head-2026-12-25')).not.toHaveAttribute('title')
  await testInfo.attach('hr-leave-team-calendar-header-no-holidays-de-1280', { body: await page.getByTestId('team-leave-month-grid').screenshot(), contentType: 'image/png' })
})
