import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockBookablePreview, mockPlannedOrders, mockLeaveApprovalDefaults } from './fixtures/hr-leave'

/**
 * AUT-1419: WHEN a leave booking spans New Year THEN the dialog announces the split per calendar year,
 * the booking succeeds in one step and the flow logs no console or network errors.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
/** Below lg the team calendar shows one week: page through the weeks until the day's cell is rendered. */
async function pageToDay(page: Page, testId: string, direction: 'Nächste Woche' | 'Vorherige Woche') {
  const cell = page.getByTestId(testId)
  const next = page.getByRole('button', { name: direction })
  for (let i = 0; i < 6 && (await cell.count()) === 0 && (await next.count()) > 0; i += 1) await next.click()
}
const LEAVE_URL = /\/api\/hr\/leave(\?|$)/

const workday = (weekday: number, isWorking: boolean) => ({
  weekday,
  isWorking,
  startTime: isWorking ? '08:00' : null,
  endTime: isWorking ? '17:35' : null,
  breakMinutes: isWorking ? 60 : 0,
})
const schedule = {
  current: {
    id: 'sched-1',
    effectiveFrom: '2026-01-01',
    siteId: null,
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => workday(weekday, weekday <= 5)),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  history: [],
}


test.describe('Leave over New Year (AUT-1419)', () => {
  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    test(`WHEN 28.12.-08.01. is booked THEN one step succeeds and the split is announced at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const problems: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`)
      })
      page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
      page.on('response', (response) => {
        if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
      })
      const posted: unknown[] = []
      // The team calendar returns the two year parts once booked, clipped to the requested month like the API does.
      const parts = [
        { id: 'part-2026', startOn: '2026-12-28', endOn: '2026-12-31', minutesCharged: 1920 },
        { id: 'part-2027', startOn: '2027-01-01', endOn: '2027-01-08', minutesCharged: 2400 },
      ].map((part) => ({
        ...part,
        employeeId: EMPLOYEE_ID,
        status: 'BOOKED',
        note: null,
        employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker' },
        createdAt: '2026-12-08T00:00:00.000Z',
        updatedAt: '2026-12-08T00:00:00.000Z',
      }))
      await page.clock.setFixedTime('2026-12-15T10:00:00Z')

      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
        route.fulfill(
          json({
            employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
            clockState: 'CLOCKED_OUT',
            remainingLeaveMinutes: 12875,
            timezone: 'Europe/Vienna',
          }),
        ),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
        route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
      await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) =>
        route.fulfill(json({ data: [{ id: 'h-1', name: 'Neujahr', observedOn: '2026-01-01', repeatsAnnually: true, isClosed: true, openTime: null, closeTime: null, source: 'IMPORTED' }] })),
      )
      await mockPlannedOrders(page)
      await mockBookablePreview(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
      await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
      await mockLeaveApprovalDefaults(page)
      await page.route(LEAVE_URL, (route) => {
        if (route.request().method() !== 'POST') {
          const query = new URL(route.request().url()).searchParams
          const from = query.get('from') ?? ''
          const to = query.get('to') ?? ''
          return route.fulfill(json(posted.length ? parts.filter((part) => part.startOn <= to && part.endOn >= from) : []))
        }
        posted.push(route.request().postDataJSON())
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'leave-1', employeeId: EMPLOYEE_ID, startOn: '2026-12-28', endOn: '2026-12-31', status: 'BOOKED', minutesCharged: 1920, note: null, createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z' }),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
        route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
      )

      await new AutoCorePage(page, '').navigate('/hr/leave')
      await page.getByRole('button', { name: '+ Urlaub' }).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('textbox', { name: 'Beginn', exact: true }).fill('2026-12-28')
      await dialog.getByRole('textbox', { name: 'Ende', exact: true }).fill('2027-01-08')
      await expect(dialog.getByTestId('leave-year-split')).toHaveText('Wird auf 2026 und 2027 aufgeteilt.')
      await testInfo.attach(`hr-leave-year-split-hint-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: 'Buchen', exact: true }).click()
      await expect(dialog).toBeHidden()
      expect(posted).toEqual([{ employeeId: EMPLOYEE_ID, leaveType: 'VACATION', startOn: '2026-12-28', endOn: '2027-01-08' }])
      await testInfo.attach(`hr-leave-year-split-booked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      const calendar = page.getByTestId(`leave-cell-${EMPLOYEE_ID}-2026-12-30`)
      await pageToDay(page, `leave-cell-${EMPLOYEE_ID}-2026-12-30`, 'Nächste Woche')
      // The name proves the bookings are loaded; before that the calendar can still replace its cells.
      await expect(calendar).toHaveAccessibleName(/Urlaub/)
      await calendar.scrollIntoViewIfNeeded()
      await pageToDay(page, `leave-cell-${EMPLOYEE_ID}-2026-12-27`, 'Vorherige Woche')
      await expect(page.getByTestId(`leave-cell-${EMPLOYEE_ID}-2026-12-27`)).not.toContainText('Urlaub')
      await testInfo.attach(`hr-leave-year-split-calendar-dec-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('region', { name: 'Teamurlaub' }).getByRole('button', { name: 'Folgemonat' }).click()
      const january = page.getByTestId(`leave-cell-${EMPLOYEE_ID}-2027-01-05`)
      await pageToDay(page, `leave-cell-${EMPLOYEE_ID}-2027-01-05`, 'Nächste Woche')
      await expect(january).toHaveAccessibleName(/Urlaub/)
      await january.scrollIntoViewIfNeeded()
      await pageToDay(page, `leave-cell-${EMPLOYEE_ID}-2027-01-09`, 'Nächste Woche')
      await expect(page.getByTestId(`leave-cell-${EMPLOYEE_ID}-2027-01-09`)).not.toContainText('Urlaub')
      await testInfo.attach(`hr-leave-year-split-calendar-jan-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }
})
