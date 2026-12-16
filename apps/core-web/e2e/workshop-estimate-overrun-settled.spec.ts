import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

/**
 * AUT-2655: the estimate card warns about an overrun only while the customer still has to be told (or declined).
 * Once the customer agreed to the current total, the card shows one neutral line. The API is mocked.
 */

const ORDER_ID = 'order-est-overrun-settled'
const SENT_AT = '2026-10-10T08:05:00.000Z'

const WARNING = {
  total_over_threshold: true,
  new_work_lines: false,
  approved_total_gross: '331.20',
  current_total_gross: '456.00',
  threshold_pct: '15.00',
  new_line_count: 0,
  detected_at: '2026-10-12T08:00:00.000Z',
  notified_at: '2026-10-13T09:00:00.000Z',
  notified_channel: 'PHONE',
  notified_amount_gross: '456.00',
  customer_reaction: 'AGREED',
  note: null,
  requires_customer_notice: false,
}

function version(id: string, number: number, status: 'APPROVED') {
  return {
    id,
    version: number,
    status,
    sent_at: SENT_AT,
    valid_from: SENT_AT,
    valid_until: '2026-10-24T08:05:00.000Z',
    total_net: '0.00',
    total_tax: '0.00',
    total_gross: '331.20',
    snapshot_sha256: 'b'.repeat(64),
    legal_text_version: 'kv-legal-de-v1',
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
    approval: null,
  }
}

async function mockOrder(page: Page, warning: typeof WARNING): Promise<void> {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0780', status: 'IN_PROGRESS' })
  const customer = createMockCustomer()
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill(
      json({
        data: [
          {
            id: 'est-overrun-settled',
            workshop_order_id: ORDER_ID,
            estimate_number: 'KV-2026-0006',
            year: 2026,
            created_at: '2026-10-10T08:00:00.000Z',
            versions: [version('v1', 1, 'APPROVED')],
            overrun_warning: warning,
            send_enabled: true,
            customer_send_blockers: [],
            overrun_threshold_pct: '15.00',
          },
        ],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
}

test.describe('Workshop order: overrun warning after the customer agreed', () => {
  for (const width of [1280, 375]) {
    test(`agreed to the current total shows only the neutral line (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await mockOrder(page, WARNING)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const line = page.getByTestId('estimate-overrun-settled')
      await expect(line).toBeVisible()
      await expect(line).toContainText('456,00')
      await expect(line).toContainText('Zugestimmt')
      await expect(page.getByTestId('estimate-overrun-banner')).toHaveCount(0)

      await line.scrollIntoViewIfNeeded()
      await testInfo.attach(`overrun-settled-neutral-line-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('declined keeps the warning banner (1280px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockOrder(page, { ...WARNING, customer_reaction: 'DECLINED' })
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

    const banner = page.getByTestId('estimate-overrun-banner')
    await expect(banner).toBeVisible()
    await expect(page.getByTestId('estimate-overrun-settled')).toHaveCount(0)
    await banner.scrollIntoViewIfNeeded()
    await testInfo.attach('overrun-declined-banner-stays-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
