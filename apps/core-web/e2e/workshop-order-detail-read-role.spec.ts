import { expect, test, type Page } from '@playwright/test'
import { mockCursorList } from './utils/cursor-list-mock'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEstimateSignatureReads, mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { openMoreDetails } from './utils/workshop-order-page'

/** AUT-2406: ACCOUNTING (workshop.order.read only) sees no write buttons and triggers no 403 reads on the order page. */
const ORDER_ID = 'wo-2406'
const FORBIDDEN_READS = [
  /\/api\/vehicles\/[^/?]+$/,
  /\/api\/workshop-orders\/[^/]+\/measurements/,
  /\/api\/workshop-orders\/inspection-device-sources/,
  /\/api\/tyre-sets\/by-vehicle\//,
  /\/api\/settings\/catalog-providers/,
  /\/api\/workshop-orders\/[^/]+\/tyre-measurements/,
]

/** AUT-3896: € 288,00 above the approval; accounting reads it. */
const estimate = {
  id: 'est-3896',
  estimate_number: 'KV-2026-0038',
  current_total_gross: '611.88',
  deviation_pct: '88.9',
  deviates: true,
  overrun_warning: null,
  send_enabled: false,
  customer_send_blockers: [],
  versions: [
    { id: 'v1', version: 1, status: 'APPROVED', total_gross: '323.88', sent_at: null, valid_until: null, approval: null },
  ],
}

/** A scheduled order with bay and time slot: the only state in which the date and time controls exist. */
const scheduledOrder = {
  ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0051', status: 'SCHEDULED' }),
  bayId: 'bay-1',
  bay_id: 'bay-1',
  scheduledStartAt: '2030-08-21T06:00:00.000Z',
  scheduledEndAt: '2030-08-21T07:30:00.000Z',
  scheduled_start_at: '2030-08-21T06:00:00.000Z',
  scheduled_end_at: '2030-08-21T07:30:00.000Z',
}

async function openOrder(page: Page, role: 'ACCOUNTING' | 'ADMIN', options: { scheduled?: boolean } = {}) {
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
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/estimates`, { data: [estimate] })
  await mockEstimateSignatureReads(page)
  if (options.scheduled) await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, scheduledOrder)
  await page.goto(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: /WO-2026-0051/ }).first()).toBeVisible()
  if (!options.scheduled) await page.getByRole('button', { name: deWorkshop.checkout.primaryAction }).click()
  return requested
}

test.describe('Workshop order detail for a read-only role (AUT-2406, AUT-3896)', () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ] as const) {
    test(`${viewport.width}px: WHEN ACCOUNTING opens a completed order THEN the approval and difference show, no write button and no forbidden read (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const requested = await openOrder(page, 'ACCOUNTING')

      await expect(page.getByTestId('cost-frame')).toContainText('€ 323,88')
      await expect(page.getByTestId('cost-frame')).toContainText('+€ 288,00')
      await expect(page.getByTestId('checkout-overrun-hint')).toContainText('€ 288,00')
      await expect(page.getByRole('button', { name: deWorkshop.estimateCard.sendToCustomer })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.estimateCard.create })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.createDraft })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.reopenTask })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.measurementsSection.import })).toHaveCount(0)
      await expect(page.getByTestId('order-pickup-trigger')).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.orderPage.side.addNote })).toHaveCount(0)
      if (viewport.width < 600) await expectNoPageScroll(page)
      await page.waitForLoadState('networkidle')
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

  test('WHEN ACCOUNTING opens a scheduled order THEN date and time controls are absent (DE)', async ({ page }, testInfo) => {
    await openOrder(page, 'ACCOUNTING', { scheduled: true })

    const details = await openMoreDetails(page)
    await expect(details.getByText(deWorkshop.orderHeader.promisedTime)).toBeVisible()
    await expect(page.getByTestId('order-date-picker')).toHaveCount(0)
    await expect(page.getByTestId('order-times-trigger')).toHaveCount(0)
    await testInfo.attach('workshop-order-detail-accounting-scheduled-no-date-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN ADMIN opens a scheduled order THEN date and time controls show (DE)', async ({ page }, testInfo) => {
    await openOrder(page, 'ADMIN', { scheduled: true })

    await openMoreDetails(page)
    await expect(page.getByTestId('order-date-picker')).toBeVisible()
    await expect(page.getByTestId('order-times-trigger')).toBeVisible()
    await testInfo.attach('workshop-order-detail-admin-scheduled-date-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

test.describe('Workshop order list create entry (AUT-2406)', () => {
  async function openList(page: Page, role: 'ACCOUNTING' | 'ADMIN') {
    await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    }
    await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
    await page.goto('/workshop/orders')
    await expect(page.getByRole('heading', { name: deWorkshop.orders.list.title })).toBeVisible()
  }

  test('WHEN ACCOUNTING opens the order list THEN there is no Auftrag button (DE)', async ({ page }, testInfo) => {
    await openList(page, 'ACCOUNTING')

    await expect(page.locator('#main-content').getByRole('link', { name: deWorkshop.orders.list.partsPickQueue })).toBeVisible()
    await expect(page.getByRole('button', { name: deWorkshop.orders.list.newOrder, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: deWorkshop.orders.list.emptyAction })).toHaveCount(0)
    await testInfo.attach('workshop-order-list-accounting-no-new-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN ADMIN opens the order list THEN the Auftrag button shows (DE)', async ({ page }, testInfo) => {
    await openList(page, 'ADMIN')

    await expect(page.getByRole('button', { name: deWorkshop.orders.list.newOrder, exact: true })).toBeVisible()
    await testInfo.attach('workshop-order-list-admin-new-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
