import { expect, test } from '@playwright/test'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }

/** AUT-2599 U8: Buchhaltungsexport and Erlösgruppen are reachable under Finanzen and in Strg+K. */
const EXPORT_HREF = '/settings/finance?subtab=accounting-export'
const GROUPS_HREF = '/settings/revenue-groups'

test.describe('Finance settings links (AUT-2599)', () => {
  test('WHEN the app opens at 1280px THEN the Finanzen group links to Buchhaltungsexport and Erlösgruppen', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/dashboard')
    const exportLink = page.locator(`a[href="${EXPORT_HREF}"]`)
    await expect(exportLink).toContainText(deNav.modules.accountingExportSettings)
    await expect(page.locator(`a[href="${GROUPS_HREF}"]`)).toContainText(deNav.modules.revenueGroups)
    await exportLink.scrollIntoViewIfNeeded()
    await expect(exportLink).toBeInViewport()
    await testInfo.attach('aut-2599-finance-nav-links-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`WHEN Strg+K searches the labels at ${viewport.width}px THEN both links are found`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await page.goto('/dashboard')
      await page.waitForLoadState('networkidle')
      await page.keyboard.press('Control+k')
      const searchInput = page.getByPlaceholder(deNav.globalSearch.placeholder)
      await expect(searchInput).toBeVisible()
      for (const [name, label] of [
        ['revenue-groups', deNav.modules.revenueGroups],
        ['accounting-export', deNav.modules.accountingExportSettings],
      ] as const) {
        await searchInput.fill(label)
        await expect(page.getByRole('option', { name: new RegExp(label) }).first()).toBeVisible()
        await testInfo.attach(`aut-2599-cmdk-${name}-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }
    })
  }
})
