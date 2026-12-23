import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmployeesApi } from './utils/hr-employee-mocks'
import { createMockEmployee } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-3943: productive share per person with a "valid from" date in the employee detail sheet. */
const EMPLOYEE_ID = '55555555-5555-4555-8555-555555555555'

const apprentice = {
  ...createMockEmployee({ id: EMPLOYEE_ID, name: 'Lena Lehrling', sortOrder: 0 }),
  role: 'APPRENTICE',
  userId: null as string | null,
  motherLanguageCode: null as string | null,
  hiredOn: '2026-01-01',
}

type Entry = { effectiveFrom: string | null; productivePercent: number; role: string }

async function mockProductivity(page: Page, status = 200, today = '') {
  const puts: Array<{ effectiveFrom: string; productivePercent: number }> = []
  let currentPercent = 50
  let entries: Entry[] = []
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/productivity$`), async (route) => {
    if (status >= 400) return route.fulfill({ status, json: { message: 'boom' } })
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as (typeof puts)[number]
      puts.push(body)
      // With `today`, a later date does not change today's share.
      if (!today || body.effectiveFrom <= today) currentPercent = body.productivePercent
      entries = [
        { effectiveFrom: null, productivePercent: 50, role: 'APPRENTICE' },
        { effectiveFrom: body.effectiveFrom, productivePercent: body.productivePercent, role: 'APPRENTICE' },
      ]
    }
    return route.fulfill({ json: { currentPercent, entries } })
  })
  return puts
}

async function openProductivity(page: Page, width: number) {
  await mockEmployeesApi(page, { employee: apprentice })
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, '').navigate(`/hr/employees?employee=${EMPLOYEE_ID}`)
  await expect(page.getByTestId('employee-detail-sheet')).toBeVisible()
  const toggle = page.getByTestId('employee-section-productivity').getByRole('button', { name: /^(Produktiv|Productive)/ })
  await toggle.click()
  await toggle.scrollIntoViewIfNeeded()
}

test('WHEN an apprentice is opened THEN 50 percent is preset and a new share with a date is saved', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const puts = await mockProductivity(page)
  await openProductivity(page, 375)

  const section = page.getByTestId('employee-productivity')
  await expect(page.getByTestId('employee-productivity-current')).toHaveText('Heute produktiv: 50 %')
  const save = section.getByRole('button', { name: 'Anteil speichern' })
  await expect(save).toBeDisabled()
  await expect(section.getByTestId('disabled-reason')).toHaveText('Noch nichts geändert')
  await save.scrollIntoViewIfNeeded()
  await testInfo.attach('productivity-apprentice-preset-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await section.getByLabel('Anteil (%)').fill('101')
  await expect(section.getByTestId('disabled-reason')).toHaveText('Anteil von 0 bis 100 eingeben')
  await testInfo.attach('productivity-invalid-share-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await section.getByLabel('Anteil (%)').fill('75')
  await section.getByLabel('Gültig ab').fill('01.03.2026')
  await section.getByLabel('Gültig ab').press('Tab')
  expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expectNoPageScroll(page)
  await save.click()

  await expect(page.getByTestId('employee-productivity-current')).toHaveText('Heute produktiv: 75 %')
  await expect(page.getByTestId('employee-productivity-history')).toContainText('Ab 01.03.2026 · Lehrling')
  await expect(page.getByTestId('employee-productivity-history')).toContainText('Von Beginn')
  expect(puts).toEqual([{ effectiveFrom: '2026-03-01', productivePercent: 75 }])
  expect(errors).toEqual([])
  await page.getByTestId('employee-productivity-history').scrollIntoViewIfNeeded()
  await testInfo.attach('productivity-saved-history-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a future share is saved THEN the form is clean and cannot apply it from today', async ({ page }, testInfo) => {
  const puts = await mockProductivity(page, 200, new Date().toISOString().slice(0, 10))
  await openProductivity(page, 375)
  const section = page.getByTestId('employee-productivity')

  await section.getByLabel('Anteil (%)').fill('75')
  await section.getByLabel('Gültig ab').fill('01.02.2099')
  await section.getByLabel('Gültig ab').press('Tab')
  const save = section.getByRole('button', { name: 'Anteil speichern' })
  await save.click()

  await expect(page.getByTestId('employee-productivity-history')).toContainText('Ab 01.02.2099')
  await expect(page.getByTestId('employee-productivity-current')).toHaveText('Heute produktiv: 50 %')
  await expect(section.getByLabel('Anteil (%)')).toHaveValue('50')
  await expect(save).toBeDisabled()
  await expect(section.getByTestId('disabled-reason')).toHaveText('Noch nichts geändert')
  expect(puts).toEqual([{ effectiveFrom: '2099-02-01', productivePercent: 75 }])
  await save.scrollIntoViewIfNeeded()
  await testInfo.attach('productivity-future-share-clean-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN no change was recorded THEN the history says so', async ({ page }, testInfo) => {
  await mockProductivity(page)
  await openProductivity(page, 1280)
  await expect(page.getByTestId('employee-productivity')).toContainText('Noch keine Änderung erfasst.')
  await page.getByText('Noch keine Änderung erfasst.').scrollIntoViewIfNeeded()
  await testInfo.attach('productivity-empty-history-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the share cannot be loaded THEN an error is shown', async ({ page }, testInfo) => {
  await mockProductivity(page, 500)
  await openProductivity(page, 375)
  const alert = page.getByTestId('employee-section-productivity').getByRole('alert')
  await expect(alert).toHaveText('Produktivanteil nicht geladen', { timeout: 20_000 })
  await alert.scrollIntoViewIfNeeded()
  await testInfo.attach('productivity-load-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
