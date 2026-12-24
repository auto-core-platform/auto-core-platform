import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { AVG_MINUTES, EMPLOYEE_ID, employee, schedule } from './utils/leave-allowance-fixtures'

/**
 * AUT-4241: WHEN the leave detail opens THEN it explains the hire-year allowance; WHEN 25 years of service are
 * reached in Austria THEN it offers the higher allowance for one click, never applied on its own.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const ANNUAL_MINUTES = 25 * AVG_MINUTES
const RAISE_MINUTES = 30 * AVG_MINUTES
const veteran = {
  ...employee,
  hiredOn: '2001-03-01',
  leaveServiceFrom: null,
  leaveCountry: 'AT',
  leaveRaiseMinutes: RAISE_MINUTES,
  annualLeaveMinutes: ANNUAL_MINUTES,
  remainingLeaveMinutes: ANNUAL_MINUTES,
  entitledLeaveMinutes: ANNUAL_MINUTES,
}

type Mock = { current: Record<string, unknown>; writes: unknown[]; saveStatus: number }

async function mockDetail(page: Page, mock: Mock) {
  const emptyPage = { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } }
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) => route.fulfill(json(emptyPage)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [mock.current], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}$`), (route) => {
    const data = route.request().postDataJSON() as Record<string, unknown>
    mock.writes.push(data)
    mock.current = { ...mock.current, ...data }
    return route.fulfill(json(mock.current))
  })
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/leave-balance`), (route) => {
    const data = route.request().postDataJSON() as { allowanceMinutes: number; year: number }
    mock.writes.push(data)
    if (mock.saveStatus !== 200) return route.fulfill(json({ message: 'Speichern fehlgeschlagen' }, mock.saveStatus))
    mock.current = { ...mock.current, annualLeaveMinutes: data.allowanceMinutes, leaveRaiseMinutes: null }
    return route.fulfill(json({ employeeId: EMPLOYEE_ID, year: data.year, allowanceMinutes: data.allowanceMinutes, carryoverMinutes: 0, remainingMinutes: data.allowanceMinutes }))
  })
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
}

function collectProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  return problems
}

async function openLeaveSection(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, '').navigate(`/hr/employees?employee=${EMPLOYEE_ID}`)
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
  return sheet
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const width of [375, 1280]) {
  test(`AUT-4241: WHEN 25 years are reached THEN one click confirms the higher allowance (${width}px)`, async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    const mock: Mock = { current: veteran, writes: [], saveStatus: 200 }
    await mockDetail(page, mock)
    const sheet = await openLeaveSection(page, width)

    await expect(sheet.getByLabel('Dienstzeit für Urlaub ab')).toHaveValue('01.03.2001')
    const raise = sheet.getByRole('button', { name: 'Anspruch auf 30 Tage erhöhen' })
    await raise.scrollIntoViewIfNeeded()
    expect((await raise.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(mock.writes).toEqual([])
    await attach(page, testInfo, `hr-leave-raise-suggestion-de-${width}`)

    await raise.click()
    await expect(raise).toHaveCount(0)
    expect(mock.writes).toEqual([{ year: 2026, allowanceMinutes: RAISE_MINUTES }])
    await attach(page, testInfo, `hr-leave-raise-confirmed-de-${width}`)
    expect(problems).toEqual([])
  })

  test(`AUT-4241: WHEN the hire met the waiting period THEN one sentence explains the full allowance (${width}px)`, async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    const current = { ...veteran, hiredOn: '2026-03-01', leaveRaiseMinutes: null }
    await mockDetail(page, { current, writes: [], saveStatus: 200 })
    const sheet = await openLeaveSection(page, width)

    const note = sheet.getByTestId('employee-leave-proration')
    await expect(note).toHaveText('Voller Anspruch 2026 (Eintritt 01.03.2026)')
    await expect(sheet.getByTestId('employee-leave-raise')).toHaveCount(0)
    await note.scrollIntoViewIfNeeded()
    await attach(page, testInfo, `hr-leave-full-entitlement-de-${width}`)
    expect(problems).toEqual([])
  })
}

test('AUT-4241: WHEN an earlier service date is saved THEN it is sent for this employee (375px)', async ({ page }, testInfo) => {
  const problems = collectProblems(page)
  const mock: Mock = { current: { ...veteran, hiredOn: '2020-03-01', leaveRaiseMinutes: null }, writes: [], saveStatus: 200 }
  await mockDetail(page, mock)
  const sheet = await openLeaveSection(page, 375)

  const field = sheet.getByLabel('Dienstzeit für Urlaub ab')
  await field.fill('01.05.1999')
  await sheet.getByRole('button', { name: 'Dienstzeit speichern' }).click()
  await expect(sheet.getByRole('button', { name: 'Dienstzeit speichern' })).toHaveCount(0)
  await expect(field).toHaveValue('01.05.1999')
  expect(mock.writes).toEqual([{ leaveServiceFrom: '1999-05-01' }])
  await field.scrollIntoViewIfNeeded()
  await attach(page, testInfo, 'hr-leave-service-date-saved-de-375')
  expect(problems).toEqual([])
})

test('AUT-4241: WHEN confirming fails THEN the allowance stays and an error shows (375px)', async ({ page }, testInfo) => {
  const mock: Mock = { current: veteran, writes: [], saveStatus: 500 }
  await mockDetail(page, mock)
  const sheet = await openLeaveSection(page, 375)

  await sheet.getByRole('button', { name: 'Anspruch auf 30 Tage erhöhen' }).click()
  const toast = page.locator('[data-sonner-toast]').first()
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
  await expect(sheet.getByRole('button', { name: 'Anspruch auf 30 Tage erhöhen' })).toBeEnabled()
  await attach(page, testInfo, 'hr-leave-raise-error-de-375')
})

test('AUT-4241: WHEN the legal entity is German THEN there is no service date and no suggestion (375px)', async ({ page }, testInfo) => {
  const problems = collectProblems(page)
  const current = { ...veteran, leaveCountry: 'DE', hiredOn: '2026-07-01', leaveRaiseMinutes: null, leaveEntitlementMonths: 6 }
  await mockDetail(page, { current, writes: [], saveStatus: 200 })
  const sheet = await openLeaveSection(page, 375)

  await expect(sheet.getByTestId('employee-leave-proration')).toContainText('Anteilig 2026: 6 von 12 Monaten')
  await expect(sheet.getByLabel('Dienstzeit für Urlaub ab')).toHaveCount(0)
  await sheet.getByTestId('employee-leave-proration').scrollIntoViewIfNeeded()
  await attach(page, testInfo, 'hr-leave-de-prorated-de-375')
  expect(problems).toEqual([])
})
