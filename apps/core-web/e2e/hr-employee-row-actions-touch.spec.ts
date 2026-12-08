import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1398: Mitarbeiter table has a visible "..." row actions menu on touch tablets; right-click keeps working. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const employee = {
  id: 'e2',
  name: 'Ivo Inaktiv',
  role: 'MECHANIC',
  isActive: false,
  sortOrder: 0,
  motherLanguageCode: null,
  hiredOn: null,
  annualLeaveMinutes: 0,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

test.describe('Employee row actions on tablet', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
      route.fulfill(json({ data: [employee], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
    )
  })

  test('tap on "..." opens the menu with Endgültig löschen (44px target)', async ({ page }, testInfo) => {
    await new AutoCorePage(page, '').navigate('/hr/employees')
    const trigger = page.getByRole('row').filter({ hasText: 'Ivo Inaktiv' }).getByRole('button', { name: /Zeilenaktionen/ })
    await expect(trigger).toBeVisible()
    const box = await trigger.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)

    await trigger.tap()
    await expect(page.getByRole('menuitem', { name: 'Endgültig löschen' })).toBeVisible()
    await testInfo.attach('employee-row-actions-menu-de-768-touch', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('right-click on the row still opens the context menu', async ({ page }, testInfo) => {
    await new AutoCorePage(page, '').navigate('/hr/employees')
    await page.getByRole('row').filter({ hasText: 'Ivo Inaktiv' }).getByRole('cell').first().click({ button: 'right' })
    await expect(page.getByRole('button', { name: 'Endgültig löschen', exact: true })).toBeVisible()
    await testInfo.attach('employee-row-context-menu-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
