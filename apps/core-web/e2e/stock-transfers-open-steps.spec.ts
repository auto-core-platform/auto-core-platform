import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockStockTransfer } from './utils/mock-factories'

// The e2e session works at this site (AUT-1682).
const ACTIVE_SITE_ID = 'e2e-site-id'
const OTHER_SITE_ID = 'site-other'

async function mockTransfers(page: Page, transfers: ReturnType<typeof createMockStockTransfer>[]) {
  // The counter only loads transfers for a user with more than one site.
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
    const site = (id: string, code: string, name: string) => ({ id, code, name, legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([site(ACTIVE_SITE_ID, 'VIE', 'Wien'), site(OTHER_SITE_ID, 'GRZ', 'Graz')]),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transfers) })
  })
}

test.describe('Stock transfers — open steps in the menu (AUT-1682)', () => {
  test('shows the steps waiting for the active site', async ({ page }, testInfo) => {
    await mockTransfers(page, [
      createMockStockTransfer({ id: 't1', transferNumber: 'TR-2026-0001', status: 'REQUESTED', fromSiteId: ACTIVE_SITE_ID, toSiteId: OTHER_SITE_ID }),
      createMockStockTransfer({ id: 't2', transferNumber: 'TR-2026-0002', status: 'APPROVED', fromSiteId: ACTIVE_SITE_ID, toSiteId: OTHER_SITE_ID }),
      createMockStockTransfer({ id: 't3', transferNumber: 'TR-2026-0003', status: 'SHIPPED', fromSiteId: OTHER_SITE_ID, toSiteId: ACTIVE_SITE_ID }),
      createMockStockTransfer({ id: 't4', transferNumber: 'TR-2026-0004', status: 'SHIPPED', fromSiteId: ACTIVE_SITE_ID, toSiteId: OTHER_SITE_ID }),
      createMockStockTransfer({ id: 't5', transferNumber: 'TR-2026-0005', status: 'COMPLETED', fromSiteId: ACTIVE_SITE_ID, toSiteId: OTHER_SITE_ID }),
    ])
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/stock-transfers')

    const badge = page.getByTestId('stock-transfers-open-steps')
    await expect(badge).toHaveText('3')
    await expect(badge).toHaveAccessibleName('3 offene Schritte')
    await testInfo.attach('transfer-menu-open-steps-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('shows no counter when nothing waits for the active site', async ({ page }, testInfo) => {
    await mockTransfers(page, [
      createMockStockTransfer({ id: 't1', status: 'REQUESTED', fromSiteId: OTHER_SITE_ID, toSiteId: ACTIVE_SITE_ID }),
    ])
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/stock-transfers')

    await expect(page.getByRole('link', { name: 'Umlagerungen' }).first()).toBeVisible()
    await expect(page.getByTestId('stock-transfers-open-steps')).toHaveCount(0)
    await testInfo.attach('transfer-menu-no-open-steps-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
