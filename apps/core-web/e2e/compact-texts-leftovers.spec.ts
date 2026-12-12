import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_FINANCE } from './helpers/de-finance'
import { DE_HR } from './helpers/de-hr'
import { mockEmployeesApi } from './utils/hr-employee-mocks'
import { createMockEmployee, createMockListResponse } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-2264: compact texts on HR employees, new purchase bill and the sidebar. No explanatory subtitles,
 * no duplicate "Mitarbeiter" heading, no Fachbegriffe block in the sidebar.
 */
const EMPLOYEE_ID = '55555555-5555-4555-8555-555555555555'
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

const REMOVED_HR_TEXTS = [
  'Mitarbeiter, Zeiterfassung und Urlaub verwalten.',
  'Werkstattpersonal für Zuweisungen verwalten.',
  'Stammdaten und Urlaubsinformationen.',
  'Erwartete Arbeitszeiten pro Wochentag',
]

for (const width of [375, 1280] as const) {
  test.describe(`Compact texts leftovers at ${width}px (AUT-2264)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('HR employees: one Mitarbeiter label, no subtitle, create action stays', async ({ page }, testInfo) => {
      await mockEmployeesApi(page, { employee })
      await new AutoCorePage(page, '').navigate('/hr/employees')

      const create = page.getByRole('button', { name: DE_HR.employees.createButton })
      await expect(create).toBeVisible()
      await expect(page.getByRole('link', { name: DE_HR.layout.tabs.employees })).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('heading', { name: DE_HR.layout.tabs.employees })).toHaveCount(0)
      for (const text of REMOVED_HR_TEXTS) {
        await expect(page.getByText(text)).toHaveCount(0)
      }
      if (width === 375) expect((await create.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await testInfo.attach(`hr-employees-compact-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('HR employee detail: sections have no explanatory subtitles', async ({ page }, testInfo) => {
      await mockEmployeesApi(page, { employee })
      await page.setViewportSize({ width, height: 900 })
      await new AutoCorePage(page, '').navigate('/hr/employees')
      const opener =
        width === 375
          ? page.getByRole('listitem').filter({ hasText: 'Lukas Hofer' }).getByRole('button').first()
          : page.getByRole('row', { name: /Lukas Hofer/ }).first()
      await opener.click({ position: { x: 4, y: 4 } })
      const sheet = page.getByTestId('employee-detail-sheet')
      await expect(sheet).toBeVisible()
      await page.getByRole('button', { name: DE_HR.employees.detailSheet.sections.schedule }).click()
      await expect(page.getByTestId('work-schedule-editor')).toBeVisible()
      await page.getByTestId('work-schedule-editor').scrollIntoViewIfNeeded()
      for (const text of REMOVED_HR_TEXTS) {
        await expect(sheet.getByText(text)).toHaveCount(0)
      }
      await expect(sheet.getByRole('button', { name: DE_HR.employees.detailSheet.sections.master, exact: true })).toBeVisible()
      await testInfo.attach(`hr-employee-detail-compact-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('new purchase bill: no explanatory subtitle under the title', async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
      )
      await new AutoCorePage(page, '').navigate('/purchase-bills/new')

      await expect(page.getByRole('heading', { level: 1, name: DE_FINANCE.purchaseBills.form.logNewTitle })).toBeVisible()
      await expect(page.getByText('Wareneingangszeilen importieren und Lieferantenkosten abstimmen')).toHaveCount(0)
      await expectNoPageScroll(page)
      await testInfo.attach(`purchase-bill-new-compact-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('sidebar: no Fachbegriffe block on any page', async ({ page }, testInfo) => {
      await openShell(page, width)
      await expect(page.getByText('Fachbegriffe')).toHaveCount(0)
      await expect(page.locator('[data-testid^="glossary-term-"]')).toHaveCount(0)
      // The removed block sat after the last nav group: scroll there so the screenshot shows that spot.
      await page.locator('[data-sidebar="content"]').evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await expect(page.locator('[data-sidebar="footer"]')).toBeVisible()
      await testInfo.attach(`sidebar-no-fachbegriffe-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

async function openShell(page: Page, width: number) {
  await page.goto('/dashboard')
  // Wait for the page behind the sidebar first: an open mobile sheet hides it from the accessibility tree.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  if (width < 768) {
    await page.locator('[data-sidebar="trigger"]').click()
  }
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toBeVisible()
}
