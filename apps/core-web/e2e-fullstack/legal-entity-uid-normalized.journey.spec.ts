import { test, expect } from '@playwright/test'
import { gotoWithReadySession } from './harness.ts'

const TYPED_UID = 'atu 1234 5678'
const COMPACT_UID = 'ATU12345678'

for (const viewport of [
  { label: 'desktop', width: 1280, height: 900 },
  { label: '375', width: 375, height: 800 },
]) {
  test.describe(`Full-stack legal entity UID normalization (AUT-1662) ${viewport.label}`, () => {
    test(`UID typed with spaces is shown compact right after autosave and after reload (${viewport.label})`, async ({
      page,
    }, testInfo) => {
      await gotoWithReadySession(page, '/settings/legal-entities')
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const uid = page.locator('#seller-vat-id')
      await expect(uid).toBeVisible()

      const saved = page.waitForResponse(
        (res) => /\/api\/legal-entities\/[^/]+$/.test(res.url()) && res.request().method() === 'PATCH',
      )
      await uid.fill(TYPED_UID)
      expect((await saved).ok()).toBe(true)
      await expect(uid).toHaveValue(COMPACT_UID)
      await uid.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`legal-entity-uid-compact-after-save-de-${viewport.label}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.reload()
      const reloaded = page.locator('#seller-vat-id')
      await expect(reloaded).toHaveValue(COMPACT_UID)
      await reloaded.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`legal-entity-uid-compact-after-reload-de-${viewport.label}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
