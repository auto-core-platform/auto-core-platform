import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-1402: employee detail sheet with sections (Stammdaten, Arbeitszeit, Urlaub, Nachweise),
 * editable master data, one save button per section and a warning for unsaved input on close.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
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

async function mockApi(page: Page, options: { patchStatus?: number; schedule?: unknown } = {}) {
  let employee = { ...baseEmployee }
  const patches: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [employee], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}$`), async (route) => {
    if (options.patchStatus) return route.fulfill(json({ statusCode: options.patchStatus }, options.patchStatus))
    const patch = route.request().postDataJSON() as Record<string, unknown>
    patches.push(patch)
    employee = { ...employee, ...patch } as typeof employee
    return route.fulfill(json(employee))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) =>
    route.fulfill(json(options.schedule ?? { current: null, history: [] })),
  )
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  return patches
}

async function openDetail(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await new AutoCorePage(page, '').navigate('/hr/employees')
  const rowTable = page.getByRole('row', { name: /Lukas Hofer/ })
  if (await rowTable.count()) {
    await rowTable.first().click({ position: { x: 4, y: 4 } })
  } else {
    await page.getByRole('listitem').filter({ hasText: 'Lukas Hofer' }).getByRole('button').first().click({ position: { x: 4, y: 4 } })
  }
  await expect(page.getByTestId('employee-detail-sheet')).toBeVisible()
}

test.describe('Employee detail sections (AUT-1402)', () => {
  test('changes the role and saves master data with one button', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const patches = await mockApi(page)
    await openDetail(page, 1280)
    const sheet = page.getByTestId('employee-detail-sheet')

    await expect(sheet.getByRole('button', { name: 'Stammdaten speichern' })).toBeDisabled()
    await sheet.getByLabel('Rolle').click()
    await page.getByRole('option', { name: 'Serviceberater' }).click()
    await expect(page.getByTestId('employee-section-master-dirty')).toBeVisible()
    await testInfo.attach('master-role-changed-unsaved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await sheet.getByRole('button', { name: 'Stammdaten speichern' }).click()

    await expect(page.getByText('Mitarbeiter aktualisiert')).toBeVisible()
    await expect(page.getByTestId('employee-section-master-dirty')).toHaveCount(0)
    expect(patches).toEqual([{ role: 'SERVICE_ADVISOR' }])
    await testInfo.attach('master-role-saved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems, 'console/network errors').toEqual([])
  })

  test('warns about unsaved input when closing, keeps or discards it', async ({ page }, testInfo) => {
    await mockApi(page)
    await openDetail(page, 1280)
    const sheet = page.getByTestId('employee-detail-sheet')

    await sheet.getByLabel('Name').fill('Lukas H.')
    await page.keyboard.press('Escape')
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Änderungen verwerfen?')
    await testInfo.attach('unsaved-warning-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Weiter bearbeiten' }).click()
    await expect(sheet.getByLabel('Name')).toHaveValue('Lukas H.')

    await page.keyboard.press('Escape')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Verwerfen' }).click()
    await expect(page.getByTestId('employee-detail-sheet')).toHaveCount(0)
    await testInfo.attach('unsaved-discarded-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('closes without a warning when nothing changed', async ({ page }) => {
    await mockApi(page)
    await openDetail(page, 1280)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('employee-detail-sheet')).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  test('shows the error and keeps the input when saving fails', async ({ page }, testInfo) => {
    await mockApi(page, { patchStatus: 500 })
    await openDetail(page, 1280)
    const sheet = page.getByTestId('employee-detail-sheet')

    await sheet.getByLabel('Name').fill('Lukas H.')
    await sheet.getByRole('button', { name: 'Stammdaten speichern' }).click()

    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
    await expect(sheet.getByLabel('Name')).toHaveValue('Lukas H.')
    await expect(page.getByTestId('employee-section-master-dirty')).toBeVisible()
    await testInfo.attach('master-save-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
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

  test('with an existing schedule only "Korrektur speichern" shows and "Neue Version" is closed', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const day = (weekday: number) => ({
      weekday,
      isWorking: weekday <= 5,
      startTime: weekday <= 5 ? '07:30' : null,
      endTime: weekday <= 5 ? '17:00' : null,
      breakMinutes: weekday <= 5 ? 30 : 0,
    })
    await mockApi(page, {
      schedule: {
        current: {
          id: 'sched-1',
          effectiveFrom: '2026-01-01',
          siteId: null,
          days: [1, 2, 3, 4, 5, 6, 7].map(day),
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        history: [],
      },
    })
    await openDetail(page, 1280)

    await page.getByRole('button', { name: 'Arbeitszeit' }).click()
    const schedule = page.getByTestId('employee-section-schedule')
    await expect(schedule.getByRole('button', { name: 'Korrektur speichern' })).toBeVisible()
    await expect(schedule.getByRole('button', { name: 'Neue Version', exact: true })).toBeVisible()
    await expect(page.getByTestId('new-schedule-version')).toHaveCount(0)
    await expect(schedule.getByRole('button', { name: 'Version anlegen' })).toHaveCount(0)
    await schedule.getByRole('button', { name: 'Korrektur speichern' }).scrollIntoViewIfNeeded()
    await testInfo.attach('schedule-existing-version-closed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems, 'console/network errors').toEqual([])
  })

  test('is usable at 375px (44px targets, no page scroll)', async ({ page }, testInfo) => {
    await mockApi(page)
    await openDetail(page, 375)
    const sheet = page.getByTestId('employee-detail-sheet')

    for (const control of [sheet.getByLabel('Name'), sheet.getByLabel('Rolle'), sheet.getByRole('button', { name: 'Arbeitszeit' })]) {
      const box = (await control.boundingBox())!
      expect(box.height, 'control height').toBeGreaterThanOrEqual(44)
      expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(375)
    }
    await expectNoPageScroll(page)
    await testInfo.attach('master-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
