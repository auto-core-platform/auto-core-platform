import { test, expect, type Page } from '@playwright/test'
import { mockLeaveApprovalDefaults } from './fixtures/hr-leave'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1436: WHEN a morning and an afternoon half day are booked THEN the team calendar shows the left / right
 * half of the cell (month grid) and "Vm." / "Nm." (week view), and the whole cell stays clickable.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'
// Fixed clock: the visible month and week never depend on the day the test runs.
const NOW = '2026-12-14T10:00:00.000Z'

const halfDay = (id: string, day: string, dayPart: 'MORNING' | 'AFTERNOON') => ({
  id,
  employeeId: OTHER_ID,
  startOn: day,
  endOn: day,
  status: 'BOOKED',
  leaveType: 'VACATION',
  minutesCharged: 255,
  dayPart,
  note: null,
  employee: { id: OTHER_ID, name: 'Florian Brandl' },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
})
const BOOKINGS = [halfDay('33333333-3333-4333-8333-333333333331', '2026-12-15', 'MORNING'), halfDay('33333333-3333-4333-8333-333333333332', '2026-12-16', 'AFTERNOON')]

function trackErrors(page: Page): string[] {
  const errors: string[] = []
  const isFlowUrl = (url: string) => /\/api\/(hr|employees)/.test(url)
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const isResourceNoise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url)
    if (!isResourceNoise) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function mockHr(page: Page, bookings: unknown[]) {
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
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), (route) =>
    route.fulfill(json({ current: null, history: [] })),
  )
  await mockLeaveApprovalDefaults(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json(bookings)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(
      json({
        data: [
          { id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', isActive: true },
          { id: OTHER_ID, name: 'Florian Brandl', role: 'MECHANIC', isActive: true },
        ],
        meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
      }),
    ),
  )
}


test.describe('Halber Urlaubstag im Teamkalender (AUT-1436)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW)
    await mockHr(page, BOOKINGS)
  })

  test('WHEN half days are booked THEN the month grid fills the left or right half and the whole cell stays clickable (1280px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const grid = page.getByTestId('team-leave-month-grid')
    await grid.scrollIntoViewIfNeeded()
    const morning = page.getByTestId(`leave-cell-${OTHER_ID}-2026-12-15`)
    const afternoon = page.getByTestId(`leave-cell-${OTHER_ID}-2026-12-16`)
    await expect(morning).toHaveAttribute('data-day-part', 'MORNING')
    await expect(afternoon).toHaveAttribute('data-day-part', 'AFTERNOON')
    const cell = (await morning.boundingBox())!
    const fill = (await page.getByTestId(`leave-half-fill-${OTHER_ID}-2026-12-15`).boundingBox())!
    expect(Math.abs(fill.width - cell.width / 2)).toBeLessThan(2)
    const afternoonFill = (await page.getByTestId(`leave-half-fill-${OTHER_ID}-2026-12-16`).boundingBox())!
    const afternoonCell = (await afternoon.boundingBox())!
    expect(afternoonFill.x).toBeGreaterThan(afternoonCell.x + afternoonCell.width / 2 - 2)
    await afternoon.click()
    await expect(page.getByTestId('leave-booking-day-part')).toHaveText('Nachmittag')
    expect(errors).toEqual([])
    await testInfo.attach('leave-half-day-calendar-month-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN half days are booked THEN the week view shows Vm. and Nm. with 44px targets (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const week = page.getByTestId('team-leave-week-view')
    await week.scrollIntoViewIfNeeded()
    await expect(week.getByText('Vm.')).toBeVisible()
    await expect(week.getByText('Nm.')).toBeVisible()
    const box = (await page.getByTestId(`leave-cell-${OTHER_ID}-2026-12-15`).boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(errors).toEqual([])
    await testInfo.attach('leave-half-day-calendar-week-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
