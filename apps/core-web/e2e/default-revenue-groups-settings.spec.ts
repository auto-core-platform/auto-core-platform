import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { createMockFinanceSettings, createMockListResponse, createMockRevenueGroup } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-2595: default revenue group per fixed invoice source, synthetic data only. */
const copy = DE_SETTINGS.finance.defaultRevenueGroups

async function mockSettingsPage(page: Page, options: { groupsStatus?: number } = {}) {
  const patches: Array<Record<string, unknown>> = []
  let settings: Record<string, unknown> = {
    ...createMockFinanceSettings(),
    default_revenue_group_labor_id: null,
    default_revenue_group_fee_id: null,
    default_revenue_group_vehicle_margin_id: null,
    default_revenue_group_manual_id: null,
  }
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'OWNER'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push(body)
      settings = { ...settings, ...body }
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(settings) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) =>
    options.groupsStatus && options.groupsStatus >= 400
      ? route.fulfill({ status: options.groupsStatus, contentType: 'application/json', body: '{}' })
      : route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            createMockRevenueGroup({ id: 11, name: 'Services / Labor 20%', tax_rate: 20 }),
            createMockRevenueGroup({ id: 12, name: 'Parts / Goods 20%', tax_rate: 20 }),
          ]),
        }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/cost-bearer-payers'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
  return patches
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Default revenue groups setting (AUT-2595)', () => {
  for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }] as const) {
    test(`${viewport.width}px: owner picks and clears the default group of a source (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const patches = await mockSettingsPage(page)
      await page.goto('/settings/finance')

      const card = page.getByTestId('default-revenue-groups-settings')
      await card.scrollIntoViewIfNeeded()
      const labor = card.getByRole('combobox', { name: copy.sources.labor })
      await labor.click()
      await page.getByRole('option', { name: 'Services / Labor 20% (20 %)' }).click()
      await expect(labor).toContainText('Services / Labor 20%')
      expect(patches).toContainEqual({ default_revenue_group_labor_id: 11 })
      await attach(page, testInfo, `default-revenue-group-chosen-de-${viewport.width}`)

      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })
      await labor.click()
      await page.getByRole('option', { name: copy.none }).click()
      await expect(labor).toContainText(copy.none)
      expect(patches).toContainEqual({ default_revenue_group_labor_id: null })
      if (viewport.width < 600) {
        expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
        expect((await labor.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
      }
    })
  }

  test('shows the load error when the revenue groups fail to load', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockSettingsPage(page, { groupsStatus: 500 })
    await page.goto('/settings/finance')

    const card = page.getByTestId('default-revenue-groups-settings')
    await expect(card.getByText(copy.loadFailed)).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'default-revenue-group-load-error-de-1280')
  })
})
