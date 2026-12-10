import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1396: the seeded work schedule is a standard full-time model; days > 6 h without a 30 min break show a hint.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '33333333-3333-4333-8333-333333333333'
const employee = {
  id: EMPLOYEE_ID,
  name: 'Test Vollzeit',
  role: 'MECHANIC',
  sortOrder: 0,
  isActive: true,
  hiredOn: null,
  annualLeaveMinutes: 12000,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 12000,
}

type Day = [start: string, end: string, breakMinutes: number] | null
const standard: Day[] = [
  ['08:00', '17:00', 30],
  ['08:00', '17:00', 30],
  ['08:00', '17:00', 30],
  ['08:00', '17:00', 30],
  ['08:00', '12:30', 0],
  null,
  null,
]
const noBreak: Day[] = [...Array(5).fill(['07:30', '17:00', 0]), null, null] as Day[]

const scheduleOf = (days: Day[]) => ({
  current: {
    id: 'sched-1',
    effectiveFrom: '2026-01-01',
    siteId: 'site-1',
    days: days.map((day, index) => ({
      weekday: index + 1,
      isWorking: day !== null,
      startTime: day?.[0] ?? null,
      endTime: day?.[1] ?? null,
      breakMinutes: day?.[2] ?? 0,
    })),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  history: [],
})

async function openSchedule(page: Page, days: Day[], width: number) {
  await page.setViewportSize({ width, height: 900 })
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [employee], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) =>
    route.fulfill(json(scheduleOf(days))),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill(json([{ id: 'site-1', name: 'Hauptstandort' }])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
  await new AutoCorePage(page, '').navigate('/hr/employees')
  await (width < 768
    ? page.locator('[data-row-primary="true"]').first()
    : page.getByRole('cell', { name: 'Test Vollzeit' })
  ).click({ position: { x: 6, y: 6 } })
  await page.getByRole('button', { name: 'Arbeitszeit' }).click()
  await expect(page.getByTestId('work-schedule-editor')).toBeVisible()
  return problems
}

for (const width of [1280, 375]) {
  test(`AUT-1396: WHEN a day has more than 6 h and no break THEN the break hint lists the days (${width}px)`, async ({ page }, testInfo) => {
    const problems = await openSchedule(page, noBreak, width)
    const hint = page.getByTestId('schedule-break-hint').first()
    await expect(hint).toContainText('Über 6 h ohne 30 Min. Pause')
    await expect(page.locator('#schedule-site')).toHaveValue('site-1')
    await testInfo.attach(`hr-work-schedule-break-hint-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test(`AUT-1396: WHEN the schedule is the standard full-time model THEN no break hint and the site is preset (${width}px)`, async ({ page }, testInfo) => {
    const problems = await openSchedule(page, standard, width)
    await expect(page.getByTestId('schedule-break-hint')).toHaveCount(0)
    await expect(page.locator('#schedule-site')).toHaveValue('site-1')
    await testInfo.attach(`hr-work-schedule-standard-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}
