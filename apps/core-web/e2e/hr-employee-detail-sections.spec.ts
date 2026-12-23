import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmployeesApi } from './utils/hr-employee-mocks'
import { createMockEmployee } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import { isTableRow } from './utils/list-row'

/**
 * AUT-1402: employee detail sheet with sections (Stammdaten, Arbeitszeit, Urlaub, Nachweise),
 * editable master data, one save button per section and a warning for unsaved input on close.
 */
const EMPLOYEE_ID = '44444444-4444-4444-8444-444444444444'

const baseEmployee = {
  ...createMockEmployee({ id: EMPLOYEE_ID, name: 'Lukas Hofer', sortOrder: 0 }),
  userId: null as string | null,
  motherLanguageCode: null as string | null,
  hiredOn: '2026-01-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 12875,
}

const mockApi = (page: Page, options: { patchStatus?: number; schedule?: unknown } = {}) =>
  mockEmployeesApi(page, { employee: baseEmployee, ...options })

async function openDetail(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await new AutoCorePage(page, '').navigate('/hr/employees')
  const rowTable = page.getByRole('row', { name: /Lukas Hofer/ })
  if (await isTableRow(page, 'Lukas Hofer')) {
    await rowTable.first().click({ position: { x: 4, y: 4 } })
  } else {
    await page.getByRole('listitem').filter({ hasText: 'Lukas Hofer' }).getByRole('button').first().click({ position: { x: 4, y: 4 } })
  }
  await expect(page.getByTestId('employee-detail-sheet')).toBeVisible()
}

test.describe('Employee detail sections (AUT-1402)', () => {

  test('warns about unsaved input when closing, keeps or discards it', async ({ page }, testInfo) => {
    await mockApi(page)
    await openDetail(page, 1280)
    const sheet = page.getByTestId('employee-detail-sheet')

    await sheet.getByLabel('Name').fill('Lukas H.')
    await expect(page.getByTestId('employee-section-master-dirty')).toBeVisible()
    await page.keyboard.press('Escape')
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Änderungen verwerfen?')
    await testInfo.attach('unsaved-warning-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Weiter bearbeiten' }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(sheet.getByLabel('Name')).toHaveValue('Lukas H.')

    await sheet.getByLabel('Name').focus()
    await expect(sheet.getByLabel('Name')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toContainText('Änderungen verwerfen?')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Verwerfen' }).click()
    await expect(page.getByTestId('employee-detail-sheet')).toHaveCount(0)
    await testInfo.attach('unsaved-discarded-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('sections: schedule and leave start collapsed, one save button each', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await mockApi(page)
    await openDetail(page, 1280)

    await expect(page.getByTestId('work-schedule-editor')).toBeHidden()
    await page.getByRole('button', { name: 'Arbeitszeit' }).click()
    await expect(page.getByTestId('first-schedule-version')).toBeVisible()
    await page.getByRole('button', { name: 'Urlaub', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Urlaub speichern' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Anspruch speichern' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Urlaubssaldo speichern' })).toHaveCount(0)
    await page.getByTestId('employee-section-leave').scrollIntoViewIfNeeded()
    await expect(page.getByRole('button', { name: 'Urlaub speichern' })).toBeInViewport()
    await testInfo.attach('sections-expanded-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems, 'console/network errors').toEqual([])
  })

  test('is usable at 375px (44px targets, no page scroll)', async ({ page }, testInfo) => {
    await mockApi(page)
    await openDetail(page, 375)
    const sheet = page.getByTestId('employee-detail-sheet')

    await test.step('master data controls have 44px targets', async () => {
      for (const control of [sheet.getByLabel('Name'), sheet.getByLabel('Rolle'), sheet.getByRole('button', { name: 'Arbeitszeit' })]) {
        const box = (await control.boundingBox())!
        expect(box.height, 'control height').toBeGreaterThanOrEqual(44)
        expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(375)
      }
      await expectNoPageScroll(page)
      await testInfo.attach('master-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })

    // AUT-1391: the login account picker is a 44px target inside the screen and opens on a phone.
    await test.step('account picker has 44px target and opens', async () => {
      const trigger = page.getByLabel('Benutzerkonto')
      await expect(trigger).toBeVisible()
      const box = (await trigger.boundingBox())!
      expect(box.height, 'picker height').toBeGreaterThanOrEqual(44)
      expect(box.x + box.width, 'picker right edge').toBeLessThanOrEqual(375)
      await expectNoPageScroll(page)
      await trigger.click()
      await expect(page.getByRole('option', { name: 'Kein Konto' })).toBeVisible()
      await testInfo.attach('account-picker-open-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
})
