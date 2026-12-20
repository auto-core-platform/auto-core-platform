import { expect, type Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { mockEmployeesApi, watchForErrors } from '../utils/hr-employee-mocks'

/** Shared mocks for the employee detail work-schedule specs (AUT-1396, AUT-1414). */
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
export const standard: Day[] = [
  ['08:00', '17:00', 30],
  ['08:00', '17:00', 30],
  ['08:00', '17:00', 30],
  ['08:00', '17:00', 30],
  ['08:00', '12:30', 0],
  null,
  null,
]

export const scheduleOf = (days: Day[], planned: string[] = []) => {
  const version = (id: string, effectiveFrom: string) => ({
    id,
    effectiveFrom,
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
  })
  const current = version('sched-1', '2026-01-01')
  return {
    current,
    history: [current, ...planned.map((date, index) => version(`sched-planned-${index}`, date))],
  }
}

export async function openSchedule(page: Page, days: Day[], width: number, planned: string[] = []) {
  await page.setViewportSize({ width, height: 900 })
  const problems = watchForErrors(page)
  await mockEmployeesApi(page, { employee, schedule: scheduleOf(days, planned) })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill(json([{ id: 'site-1', name: 'Hauptstandort' }])),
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
