import { test, expect, type Page } from '@playwright/test'
import commonDe from '../../../locales/de/common.json' with { type: 'json' }

const E2E_BUNDLED_VERSION = 'v1.0.0-e2e'

// Other role=status regions (e.g. the dashboard's lazy "loading widgets" hint) can be on screen at the same
// time, so scope to the version banner by its button instead of matching every status region.
const versionBanner = (page: Page) =>
  page.getByRole('status').filter({ has: page.getByRole('button', { name: commonDe.appVersion.reload }) })

test.describe('New version available banner', () => {
  test('shows banner when version.json reports a newer release', async ({ page }) => {
    await page.route('**/version.json**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 'v9.9.9-new-release' }),
      })
    })

    await page.goto('/dashboard')
    await page.waitForLoadState('networkidle')

    await expect(versionBanner(page)).toContainText(commonDe.appVersion.available)
    await expect(page.getByRole('button', { name: commonDe.appVersion.reload })).toBeVisible()
  })

  test('does not show banner when version.json matches the bundled release', async ({ page }) => {
    await page.route('**/version.json**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: E2E_BUNDLED_VERSION }),
      })
    })

    await page.goto('/dashboard')
    await page.waitForLoadState('networkidle')

    await expect(versionBanner(page)).toHaveCount(0)
  })
})
