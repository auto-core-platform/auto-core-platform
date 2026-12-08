import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1404: the employee list shows the core columns without horizontal scrolling at 1440 and 768 px.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const employee = (index: number, name: string) => ({
  id: `11111111-1111-4111-8111-11111111111${index}`,
  name,
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 0,
  userId: null,
  motherLanguageCode: null,
  hiredOn: '2026-01-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 12875,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

async function mockEmployees(page: Page, rows: unknown[], status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(
      status === 200
        ? json({ data: rows, meta: { total: rows.length, page: 1, limit: 100, totalPages: 1 } })
        : json({ message: 'Server error' }, status),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
}

/** Horizontal overflow of the table container and the right edge (px) a header sticks out past its visible area. */
async function tableOverflow(page: Page) {
  return page.getByRole('table').first().evaluate((table) => {
    const container = table.parentElement as HTMLElement
    return container.scrollWidth - container.clientWidth
  })
}

async function headerCutOff(page: Page, name: RegExp) {
  return page.getByRole('table').first().getByRole('columnheader', { name }).evaluate((header) => {
    const container = (header.closest('table') as HTMLElement).parentElement as HTMLElement
    return header.getBoundingClientRect().right - container.getBoundingClientRect().right
  })
}

for (const width of [1440, 768]) {
  test(`core columns are visible at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 768 ? 1024 : 900 })
    await mockEmployees(page, [
      employee(1, 'Markus Huber'),
      {
        ...employee(2, 'Eva Berger'),
        userId: '22222222-2222-4222-8222-222222222222',
        userDisplayName: 'Eva Berger-Hohenzollern-Sigmaringen',
        userEmail: 'eva.berger-hohenzollern-sigmaringen@sehr-lange-werkstatt-domain-beispiel.example',
      },
    ])
    await new AutoCorePage(page, '').navigate('/hr/employees')

    const table = page.getByRole('table').first()
    await expect(table).toBeVisible()
    for (const header of ['Name', 'Rolle', 'Aktiv', 'Rest']) {
      await expect(table.getByRole('columnheader', { name: new RegExp(header) })).toBeVisible()
    }
    await expect(table.getByRole('columnheader', { name: /Muttersprache|Reihenfolge im Planer/ })).toHaveCount(0)
    if (width >= 1440) {
      expect(await tableOverflow(page)).toBeLessThanOrEqual(0)
    } else {
      // 768 px: the sidebar leaves ~460 px; the four core columns stay in view (Anmeldung may scroll).
      for (const header of [/^Name/, /^Rolle/, /^Aktiv/, /^Rest/]) {
        expect(await headerCutOff(page, header)).toBeLessThanOrEqual(1)
      }
    }
    await testInfo.attach(`employee-table-core-columns-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}

test('empty list shows no overflow at 1440px', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockEmployees(page, [])
  await new AutoCorePage(page, '').navigate('/hr/employees')
  await expect(page.getByText('Keine Ergebnisse.')).toBeVisible()
  expect(await tableOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('employee-table-empty-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
})

test('error state shows message and retry at 1440px', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockEmployees(page, [], 500)
  await new AutoCorePage(page, '').navigate('/hr/employees')
  await expect(page.getByRole('alert').getByRole('button', { name: /Erneut/ })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Mitarbeiter konnten nicht geladen werden')).toBeVisible()
  await expect(page.getByText('Keine Ergebnisse.')).toHaveCount(0)
  expect(await tableOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('employee-table-error-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
})
