import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1414 (setup from AUT-1396): the seeded work schedule is a standard full-time model; days > 6 h without a 30 min break show a hint.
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


/** Horizontal overflow (px) of the schedule table inside its scroll container; header right edge past the panel. */
async function scheduleOverflow(page: Page) {
  return page.getByTestId('work-schedule-editor').getByRole('table').first().evaluate((table) => {
    const container = table.parentElement as HTMLElement
    const cell = table.querySelector('tbody tr:first-child td:last-child') as HTMLElement
    return {
      overflow: container.scrollWidth - container.clientWidth,
      cellCutOff: cell.getBoundingClientRect().right - container.getBoundingClientRect().right,
      inputClipped: [...table.querySelectorAll('input:not([type=checkbox])')].some((input) => (input as HTMLInputElement).scrollWidth > (input as HTMLInputElement).clientWidth),
    }
  })
}

for (const width of [1440, 768, 390]) {
  test(`AUT-1414: WHEN the schedule is opened at ${width}px THEN all five columns fit without horizontal scroll`, async ({ page }, testInfo) => {
    const problems = await openSchedule(page, standard, width)
    await expect(page.getByRole('columnheader', { name: /Pause/i }).first()).toBeVisible()
    const measured = await scheduleOverflow(page)
    expect(measured.overflow).toBeLessThanOrEqual(1)
    expect(measured.cellCutOff).toBeLessThanOrEqual(1)
    expect(measured.inputClipped).toBe(false)
    await testInfo.attach(`hr-work-schedule-columns-fit-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test(`AUT-1414: WHEN a new version is started at ${width}px THEN all five columns fit without horizontal scroll`, async ({ page }, testInfo) => {
    const problems = await openSchedule(page, standard, width)
    await page.getByRole('button', { name: /Neue Version/i }).first().click()
    await expect(page.getByRole('columnheader', { name: /Pause/i }).first()).toBeVisible()
    const measured = await scheduleOverflow(page)
    expect(measured.overflow).toBeLessThanOrEqual(1)
    expect(measured.cellCutOff).toBeLessThanOrEqual(1)
    expect(measured.inputClipped).toBe(false)
    await testInfo.attach(`hr-work-schedule-new-version-fit-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}
