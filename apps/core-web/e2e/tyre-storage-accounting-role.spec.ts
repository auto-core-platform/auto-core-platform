import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock'
import { createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'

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
      await expect(page.getByText('Kein Zugriff')).toBeVisible()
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
      await expect(page.getByText('Kein Zugriff')).toBeVisible()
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
  // Positive control: a gated entry ACCOUNTING does hold is there, so the sidebar has loaded its permissions.
  await expect(page.getByRole('link', { name: 'Inventuren' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Reifenlager' })).toHaveCount(0)
  await testInfo.attach('tyre-storage-nav-accounting-hidden-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

/** Positive control for the route gate: SALES holds tyre.set.read and still gets the list. */
test('AUT-2314: SALES opens the Reifenlager list and sees no no-access note', async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'SALES'))
  await page.setViewportSize({ width: 1280, height: 800 })
  await mockScopeContextHandshake(page)
  const digest = e2eActiveScopeContextDigest(page)
  const meta = { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: digest }
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/capped-count'), (route) =>
    route.fulfill({ json: { count: 0, isCapped: false, scopeContextDigest: digest } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), (route) => route.fulfill({ json: { data: [], meta } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) => route.fulfill({
    json: { recommendationOverrides: {}, summerSwapMonth: 4, summerSwapDay: 15, winterSwapMonth: 10, winterSwapDay: 15,
      dueForSwapDays: 14, tyreQrScanEnabled: false, tyrePrepareListEnabled: false, tyreStorageReceiptEnabled: false,
      prepareLeadWorkingDays: 2 },
  }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }))

  await page.goto('/workshop/tyre-storage')
  await expect(page.getByRole('heading', { level: 1, name: 'Reifenlager' })).toBeVisible()
  await expect(page.getByText('Kein Zugriff')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Reifenlager' })).toBeVisible()
  await testInfo.attach('tyre-storage-list-sales-allowed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
