import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock'

/** ACCOUNTING holds no tyre.set.read: no menu entry, a no-access note on both routes, and no tyre requests (AUT-2314). */
async function openAsAccounting(page: Page) {
  const errors = await mockAccountingReadinessPage(page)
  const tyreRequests: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/(tyre-sets|inventory\/locations).*/), (route) => {
    tyreRequests.push(route.request().url())
    return route.fulfill({ status: 403, json: { message: 'Tyre storage access is not permitted.' } })
  })
  // The prepare list is switched on for the site, so the route gate decides on the permission alone.
  await page.addInitScript(() => window.localStorage.setItem('e2e-tyre-prepare-list-enabled', 'true'))
  return { ...errors, tyreRequests }
}

for (const viewport of [{ name: '1280', width: 1280, height: 800 }, { name: '375', width: 375, height: 800 }]) {
  test.describe(`Reifenlager as ACCOUNTING (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test(`AUT-2314: list route shows a no-access note without tyre requests (${viewport.name})`, async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses, tyreRequests } = await openAsAccounting(page)
      await page.goto('/workshop/tyre-storage')
      await expect(page.getByRole('status')).toBeVisible()
      await expect(page.getByRole('button', { name: /CSV/ })).toHaveCount(0)
      await page.waitForLoadState('networkidle')
      expect(tyreRequests, 'tyre requests').toEqual([])
      expect(failedResponses, 'failed API responses').toEqual([])
      expect(consoleErrors, 'console errors').toEqual([])
      await testInfo.attach(`tyre-storage-list-accounting-no-access-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`AUT-2314: prepare route shows a no-access note, not "not found" (${viewport.name})`, async ({ page }, testInfo) => {
      const { consoleErrors, failedResponses, tyreRequests } = await openAsAccounting(page)
      await page.goto('/workshop/tyre-storage/prepare')
      await expect(page.getByRole('status')).toBeVisible()
      await expect(page.getByText('Seite nicht gefunden')).toHaveCount(0)
      await page.waitForLoadState('networkidle')
      expect(tyreRequests, 'tyre requests').toEqual([])
      expect(failedResponses, 'failed API responses').toEqual([])
      expect(consoleErrors, 'console errors').toEqual([])
      await testInfo.attach(`tyre-storage-prepare-accounting-no-access-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

test('AUT-2314: the sidebar has no Reifenlager entry for ACCOUNTING', async ({ page }, testInfo) => {
  await openAsAccounting(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/dashboard')
  await expect(page.getByRole('navigation').first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Reifenlager' })).toHaveCount(0)
  await testInfo.attach('tyre-storage-nav-accounting-hidden-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
