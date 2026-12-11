import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-2122: four-eyes rule for stocktakes (OWNER only), synthetic data only. */
const copy = DE_SETTINGS.finance.inventoryFourEyes

async function mockSettingsPage(page: Page, role: 'OWNER' | 'ADMIN', enabled: boolean) {
  const patches: Array<Record<string, unknown>> = []
  let flag = enabled
  await page.addInitScript((activeRole) => window.localStorage.setItem('e2e-active-role', activeRole), role)
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push(body)
      if (typeof body.inventory_count_four_eyes === 'boolean') flag = body.inventory_count_four_eyes
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...createMockFinanceSettings(), inventory_count_four_eyes: flag }) })
  })
  for (const path of ['/api/finance/cost-bearer-payers', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
  return patches
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Inventory count four-eyes setting (AUT-2122)', () => {
  for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }] as const) {
    test(`${viewport.width}px: owner switches the rule on and off (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const patches = await mockSettingsPage(page, 'OWNER', false)
      await page.goto('/settings/finance')

      const toggle = page.getByRole('checkbox', { name: copy.toggle })
      await expect(toggle).not.toBeChecked()
      await toggle.click()
      await expect(toggle).toBeChecked()
      expect(patches).toContainEqual({ inventory_count_four_eyes: true })
      await toggle.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `inventory-four-eyes-on-owner-de-${viewport.width}`)

      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })
      await toggle.click()
      await expect(toggle).not.toBeChecked()
      expect(patches).toContainEqual({ inventory_count_four_eyes: false })
      if (viewport.width < 600) {
        expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
        // The checkbox itself is 16px; its label is the 44px touch target.
        const label = await page.locator('label[for="inventory-count-four-eyes"]').boundingBox()
        expect(label?.height ?? 0).toBeGreaterThanOrEqual(43.5)
      }
    })
  }

  test('admin sees the rule but cannot change it (role matrix)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const patches = await mockSettingsPage(page, 'ADMIN', true)
    await page.goto('/settings/finance')

    await expect(page.getByRole('checkbox', { name: copy.toggle })).toBeDisabled()
    await expect(page.getByTestId('inventory-count-four-eyes-settings').getByText(copy.ownerOnly)).toBeVisible()
    expect(patches).toEqual([])
    await page.getByTestId('inventory-count-four-eyes-settings').scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'inventory-four-eyes-admin-read-only-de-1280')
  })
})
