import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmployeesApi, watchForErrors } from './utils/hr-employee-mocks'
import { createMockEmployee } from './utils/mock-factories'

/** AUT-1413: the open employee detail is in the URL (`?employee=<id>`): link, reload and Back work. */
const EMPLOYEE_ID = '44444444-4444-4444-8444-444444444444'

const employee = {
  ...createMockEmployee({ id: EMPLOYEE_ID, name: 'Lukas Hofer', sortOrder: 0 }),
  userId: null as string | null,
  motherLanguageCode: null as string | null,
  hiredOn: '2026-01-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 12875,
}

async function openList(page: Page, path = '/hr/employees') {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockEmployeesApi(page, { employee })
  await new AutoCorePage(page, '').navigate(path)
}

test.describe('Employee detail in the URL (AUT-1413)', () => {
  test('opening writes ?employee, reload keeps it open, Back closes it', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openList(page)
    await page.getByRole('row', { name: /Lukas Hofer/ }).first().click({ position: { x: 4, y: 4 } })
    const sheet = page.getByTestId('employee-detail-sheet')
    await expect(sheet).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`employee=${EMPLOYEE_ID}`))

    await page.reload()
    await expect(sheet).toBeVisible()
    await expect(sheet.getByLabel('Name')).toHaveValue('Lukas Hofer')
    await testInfo.attach('employee-detail-after-reload-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.goBack()
    await expect(sheet).toBeHidden()
    await expect(page).not.toHaveURL(/employee=/)
    await testInfo.attach('employee-detail-closed-by-back-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('a shared link opens the detail directly', async ({ page }, testInfo) => {
    await openList(page, `/hr/employees?employee=${EMPLOYEE_ID}`)
    const sheet = page.getByTestId('employee-detail-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByLabel('Name')).toHaveValue('Lukas Hofer')
    await testInfo.attach('employee-detail-from-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('an unknown id in the link drops the parameter and shows the list', async ({ page }, testInfo) => {
    await openList(page, '/hr/employees?employee=00000000-0000-4000-8000-000000000000')
    await expect(page.getByRole('row', { name: /Lukas Hofer/ }).first()).toBeVisible()
    await expect(page).not.toHaveURL(/employee=/)
    await expect(page.getByTestId('employee-detail-sheet')).toBeHidden()
    await testInfo.attach('employee-unknown-link-list-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
