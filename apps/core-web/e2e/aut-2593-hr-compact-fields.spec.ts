import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmployeeSideEndpoints, mockEmployeesApi, watchForErrors } from './utils/hr-employee-mocks'
import { openSchedule, standard } from './fixtures/hr-work-schedule'

/**
 * AUT-2593: HR field errors and compact texts.
 * Work schedule: an end before the start marks the end field and says so at the field.
 * Employee list: no green "Aktiv" per row; "Nicht verknüpft" only where a mechanic needs an account.
 * Clock and leave pages: no subtitle or explainer sentences, no "Mandantenzeit".
 */
const MECHANIC_ID = '11111111-1111-4111-8111-111111111111'
const employee = (id: string, name: string, role: string, userId: string | null) => ({
  id, name, role, isActive: true, sortOrder: 0, userId, motherLanguageCode: null, hiredOn: '2026-01-01',
  annualLeaveMinutes: 12875, carryoverMinutes: 0, leaveBalanceYear: 2026, remainingLeaveMinutes: 12875,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})

for (const width of [375, 1280]) {
  test.describe(`AUT-2593 HR (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN Monday is set to 18:00-08:00 THEN the end field is aria-invalid and shows "Ende muss nach Beginn liegen"', async ({ page }, testInfo) => {
      const problems = await openSchedule(page, standard, width)
      const end = page.getByLabel('Montag Ende', { exact: true })
      await expect(end).not.toHaveAttribute('aria-invalid', 'true')
      await page.getByLabel('Montag Beginn', { exact: true }).fill('18:00')
      await end.fill('08:00')
      await expect(end).toHaveAttribute('aria-invalid', 'true')
      const message = page.getByRole('alert').filter({ hasText: 'Ende muss nach Beginn liegen' })
      await expect(message).toBeVisible()
      await message.scrollIntoViewIfNeeded()
      await expect(message).toBeInViewport()
      await expect(end).toBeInViewport()
      await testInfo.attach(`hr-work-schedule-end-invalid-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test('WHEN the employee list is loaded THEN no "Aktiv" badge per row and "Nicht verknüpft" only for a mechanic without account', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockEmployeesApi(page, {
        employee: employee(MECHANIC_ID, 'Markus Huber', 'MECHANIC', null),
        otherEmployees: [employee('22222222-2222-4222-8222-222222222222', 'Eva Berger', 'SALES', null)],
        members: [],
      })
      await mockEmployeeSideEndpoints(page, MECHANIC_ID)
      await new AutoCorePage(page, '').navigate('/hr/employees')
      await expect(page.getByText('Eva Berger').first()).toBeVisible()
      if (width >= 768) {
        const rows = page.getByRole('row').filter({ hasText: /Markus Huber|Eva Berger/ })
        await expect(rows).toHaveCount(2)
        await expect(rows.filter({ hasText: 'Aktiv' })).toHaveCount(0)
        await expect(rows.filter({ hasText: 'Eva Berger' }).getByText('Nicht verknüpft')).toHaveCount(0)
        await expect(rows.filter({ hasText: 'Markus Huber' }).getByText('Nicht verknüpft')).toHaveCount(1)
      } else {
        // Phone cards have no account column: no badge of any kind per card.
        await expect(page.getByRole('listitem').filter({ hasText: 'Aktiv' })).toHaveCount(0)
        await expect(page.getByText('Nicht verknüpft')).toHaveCount(0)
      }
      await testInfo.attach(`hr-employees-no-active-badge-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })
}
