import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1393: the create dialog has a single leave field (days). The client sends days and the server converts them
 * with the newly created work schedule, so no minute value is computed client-side.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222'
const AVG_MINUTES = 515
const created = {
  id: EMPLOYEE_ID,
  name: 'Test Tage',
  role: 'MECHANIC',
  sortOrder: 0,
  isActive: true,
  hiredOn: null,
  annualLeaveMinutes: 25 * AVG_MINUTES,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 25 * AVG_MINUTES,
}

for (const width of [1280, 375]) {
  test(`AUT-1393: WHEN 25 days are entered THEN only days are sent and no minutes field exists (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    let postedBody: Record<string, unknown> | null = null
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), async (route) => {
      if (route.request().method() === 'POST') {
        postedBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({ ...json(created), status: 201 })
        return
      }
      await route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } }))
    })
    await new AutoCorePage(page, '').navigate('/hr/employees')

    await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill('Test Tage')
    await dialog.getByLabel('Urlaub (Tage)').fill('25')
    await expect(dialog.getByLabel('Urlaub (Min.)')).toHaveCount(0)
    await testInfo.attach(`hr-employee-create-leave-days-dialog-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect.poll(() => postedBody).not.toBeNull()
    expect(postedBody).toMatchObject({ name: 'Test Tage', annualLeaveDays: 25 })
    expect(postedBody).not.toHaveProperty('annualLeaveMinutes')
    await testInfo.attach(`hr-employee-create-leave-days-submitted-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
