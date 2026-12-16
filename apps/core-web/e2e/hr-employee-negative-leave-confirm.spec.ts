import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { AVG_MINUTES, EMPLOYEE_ID, employee, OLD_DAYS, schedule } from './utils/leave-allowance-fixtures'

/**
 * AUT-2686: an allowance below the booked leave asks for confirmation with the negative remainder before saving;
 * cancelling leaves the allowance unchanged. 10 of 23 days are booked, so 5 days leave -5 remaining.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const BOOKED_DAYS = 10
const BELOW_DAYS = 5
const ABOVE_DAYS = 15

for (const width of [1280, 375]) {
  test.describe(`AUT-2686 negative leave confirm (${width}px)`, () => {
    let patches: number[]

    test.beforeEach(async ({ page }) => {
      patches = []
      await page.setViewportSize({ width, height: 812 })
      let current: Record<string, unknown> = {
        ...employee,
        remainingLeaveMinutes: (OLD_DAYS - BOOKED_DAYS) * AVG_MINUTES,
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
        route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
        route.fulfill(json({ data: [current], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
      )
      await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}$`), async (route) => {
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON() as { annualLeaveMinutes: number }
          patches.push(body.annualLeaveMinutes)
          current = {
            ...current,
            annualLeaveMinutes: body.annualLeaveMinutes,
            entitledLeaveMinutes: body.annualLeaveMinutes,
            remainingLeaveMinutes: body.annualLeaveMinutes - BOOKED_DAYS * AVG_MINUTES,
          }
        }
        await route.fulfill(json(current))
      })
      await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
      }
      await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
        route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
      )
      const scheduleLoaded = page.waitForResponse(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`))
      await new AutoCorePage(page, '').navigate('/hr/employees')
      await (width < 768 ? page.locator('[data-row-primary="true"]').first() : page.getByRole('cell', { name: /^\d+ Tage$/ }).last()).click({
        position: { x: 6, y: 6 },
      })
      await page.getByRole('dialog').getByRole('button', { name: 'Urlaub', exact: true }).click()
      await scheduleLoaded
    })

    test('WHEN the allowance is set below the booked leave THEN a confirmation shows the negative remainder', async ({ page }, testInfo) => {
      const sheet = page.getByRole('dialog')
      await sheet.getByLabel('Urlaubsanspruch (Tage)').fill(String(BELOW_DAYS))
      await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()

      const confirm = page.getByRole('alertdialog')
      await expect(confirm).toBeVisible()
      await expect(confirm.getByTestId('negative-leave-remaining')).toContainText(/-5|−5/)
      expect(patches).toEqual([])
      await testInfo.attach(`hr-leave-negative-confirm-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await confirm.getByRole('button', { name: 'Trotzdem speichern' }).click()
      await expect.poll(() => patches).toEqual([BELOW_DAYS * AVG_MINUTES])
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
    })

    test('WHEN the confirmation is cancelled THEN the allowance stays unchanged', async ({ page }, testInfo) => {
      const sheet = page.getByRole('dialog')
      await sheet.getByLabel('Urlaubsanspruch (Tage)').fill(String(BELOW_DAYS))
      await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click()

      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      expect(patches).toEqual([])
      const allowance = sheet.getByText('Urlaubsanspruch', { exact: true }).locator('xpath=..')
      await expect(allowance).toContainText(`${OLD_DAYS} Tage`)
      await testInfo.attach(`hr-leave-negative-cancelled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the allowance stays above the booked leave THEN it saves without a confirmation', async ({ page }, testInfo) => {
      const sheet = page.getByRole('dialog')
      await sheet.getByLabel('Urlaubsanspruch (Tage)').fill(String(ABOVE_DAYS))
      await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()

      await expect.poll(() => patches).toEqual([ABOVE_DAYS * AVG_MINUTES])
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await testInfo.attach(`hr-leave-above-saved-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
