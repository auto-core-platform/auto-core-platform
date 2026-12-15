import { expect, test, type Page } from '@playwright/test'
import { mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2406: ACCOUNTING (workshop.order.read only) sees no write buttons and triggers no 403 reads on the order page. */
const ORDER_ID = 'wo-2406'
const FORBIDDEN_READS = [
  /\/api\/vehicles\/[^/?]+$/,
  /\/api\/workshop-orders\/[^/]+\/measurements/,
  /\/api\/workshop-orders\/inspection-device-sources/,
  /\/api\/tyre-sets\/by-vehicle\//,
  /\/api\/settings\/catalog-providers/,
]

async function openOrder(page: Page, role: 'ACCOUNTING' | 'ADMIN') {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  const requested: string[] = []
  page.on('request', (request) => {
    if (FORBIDDEN_READS.some((pattern) => pattern.test(new URL(request.url()).pathname))) requested.push(request.url())
  })
  await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-0051')
  for (const path of [
    '/api/workshop-orders/inspection-device-sources',
    `/api/workshop-orders/${ORDER_ID}/measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements`,
    '/api/settings/catalog-providers',
    '/api/vehicles/veh-123/notices',
    '/api/vehicles/veh-123/inspection-records',
    `/api/workshop/orders/${ORDER_ID}/mechanic-findings`,
    '/api/finance/settings',
  ]) {
    await mockJson(page, path, { data: [] })
  }
  await mockJson(page, '/api/vehicles/veh-123', createMockWorkshopOrder().vehicle)
  await page.goto(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: /WO-2026-0051/ }).first()).toBeVisible()
  await page.getByRole('button', { name: deWorkshop.checkout.primaryAction }).click()
  return requested
}

test.describe('Workshop order detail for a read-only role (AUT-2406)', () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ] as const) {
    test(`${viewport.width}px: WHEN ACCOUNTING opens a completed order THEN no write button shows and no forbidden read is sent (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const requested = await openOrder(page, 'ACCOUNTING')

      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.createDraft })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.reopenTask })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.measurementsSection.import })).toHaveCount(0)
      if (viewport.width < 600) await expectNoPageScroll(page)
      await page.waitForTimeout(1000)
      expect(requested).toEqual([])
      await testInfo.attach(`workshop-order-detail-accounting-read-only-de-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN ADMIN opens the same order THEN the invoice draft button stays', async ({ page }, testInfo) => {
    await openOrder(page, 'ADMIN')

    await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.createDraft })).toBeVisible()
    await testInfo.attach('workshop-order-detail-admin-write-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
