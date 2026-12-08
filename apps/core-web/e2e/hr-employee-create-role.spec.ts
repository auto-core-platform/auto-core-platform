import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1405: office and sales staff can be created with a matching role (not forced to "Serviceberater"). */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '33333333-3333-4333-8333-333333333333'
const created = {
  id: EMPLOYEE_ID,
  name: 'Anna Buero',
  role: 'ACCOUNTING',
  sortOrder: 0,
  isActive: true,
  hiredOn: null,
  annualLeaveMinutes: 0,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 0,
}

for (const width of [1280, 375]) {
  test(`AUT-1405: WHEN an office employee is created THEN role Buchhaltung / Büro is sent and listed (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const problems: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console: ${message.text()}`)
    })
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
    )
    let postedBody: Record<string, unknown> | null = null
    let employees: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), async (route) => {
      if (route.request().method() === 'POST') {
        postedBody = route.request().postDataJSON() as Record<string, unknown>
        employees = [created]
        await route.fulfill({ ...json(created), status: 201 })
        return
      }
      await route.fulfill(json({ data: employees, meta: { total: employees.length, page: 1, limit: 100, totalPages: 1 } }))
    })
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
    }
    await new AutoCorePage(page, '').navigate('/hr/employees')

    await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill('Anna Buero')
    await dialog.getByRole('combobox').first().click()
    for (const label of ['Werkstattleiter', 'Verkauf', 'Lehrling', 'Aufbereitung', 'Sonstige', 'Teiledienst / Lager']) {
      await expect(page.getByRole('option', { name: label })).toBeVisible()
    }
    await page.getByRole('option', { name: 'Buchhaltung / Büro' }).click()
    await testInfo.attach(`hr-employee-create-role-office-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect.poll(() => postedBody).not.toBeNull()
    expect(postedBody).toMatchObject({ name: 'Anna Buero', role: 'ACCOUNTING' })
    await expect(page.getByText('Buchhaltung / Büro').first()).toBeVisible()
    await testInfo.attach(`hr-employee-create-role-listed-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
}
