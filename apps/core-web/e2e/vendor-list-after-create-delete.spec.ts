import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockVendor } from './utils/mock-factories'

/** AUT-1837: the supplier cursor list shows a created vendor (clickable, stays) and drops a deleted one at once. */

type Vendor = ReturnType<typeof createMockVendor>

function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockVendors(page: Page, rows: Vendor[]) {
  await mockCursorList(page, { path: '/api/vendors', rows })
  // Registered after the list mock, so it answers first for POST/DELETE and hands everything else on.
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataJSON() as { name: string; email: string; accountNumber: string }
    const created = createMockVendor({
      id: 'vendor-new',
      name: body.name,
      email: body.email,
      account_number: body.accountNumber,
    })
    rows.unshift(created)
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vendors\/vendor-[a-z0-9-]+$/), async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    const id = route.request().url().split('/').pop()
    const index = rows.findIndex((row) => row.id === id)
    if (index >= 0) rows.splice(index, 1)
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
}

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Vendor list after create and delete ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('created vendor appears with account number, is clickable and stays', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockVendors(page, [createMockVendor({ id: 'vendor-1', name: 'Alt Lieferant', account_number: 'K-1' })])
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors')
      await expect(page.getByText('Alt Lieferant').first()).toBeVisible()

      await page.getByRole('button', { name: 'Lieferant', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.locator('#name').fill('Autoteile Berger GmbH')
      await dialog.locator('#email').fill('office@berger.test')
      await dialog.locator('#accountNumber').fill('K-4711')
      await dialog.getByRole('button', { name: 'Lieferant speichern' }).click()

      for (const waitMs of [1000, 2000, 3000]) {
        await expect(page.getByText('Autoteile Berger GmbH').first()).toBeVisible({ timeout: waitMs })
        if (width >= 768) await expect(page.getByText('K-4711').first()).toBeVisible()
        await page.waitForTimeout(waitMs)
      }
      await expect(page.getByText('Eintrag wird angelegt…')).toHaveCount(0)
      await testInfo.attach(`vendor-created-row-stays-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      expect(problems.filter((problem) => !/\/api\/(me\/sites|saved-views|brands)/.test(problem) && !problem.includes('502'))).toEqual([])
      await page.getByText('Autoteile Berger GmbH').first().click()
      await expect(page).toHaveURL(/\/vendors\/vendor-new$/)
    })

    test('deleted vendor disappears at once', async ({ page }, testInfo) => {
      await mockVendors(page, [
        createMockVendor({ id: 'vendor-1', name: 'Bleibt GmbH', account_number: 'K-1' }),
        createMockVendor({ id: 'vendor-2', name: 'Weg GmbH', account_number: 'K-2' }),
      ])
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors')
      await expect(page.getByText('Weg GmbH').first()).toBeVisible()

      const row = page.getByRole('row').filter({ hasText: 'Weg GmbH' })
      if (await row.count()) await row.getByRole('cell').last().click({ button: 'right' })
      else await page.getByRole('listitem').filter({ hasText: 'Weg GmbH' }).getByRole('button', { name: 'Zeilenaktionen' }).click()
      await page.getByRole('menuitem', { name: 'Löschen', exact: true }).or(page.getByRole('button', { name: 'Löschen', exact: true })).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click()

      await expect(page.getByText('Lieferant gelöscht').first()).toBeVisible()
      await expect(page.getByText('Weg GmbH')).toHaveCount(0, { timeout: 1000 })
      await expect(page.getByText('Bleibt GmbH').first()).toBeVisible()
      await testInfo.attach(`vendor-deleted-row-gone-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
