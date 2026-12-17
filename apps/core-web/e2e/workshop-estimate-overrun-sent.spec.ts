import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

/**
 * AUT-1923: once a revised estimate that covers the current total is sent, the overrun banner names it and waits for
 * the customer's answer. Cancelling the revised-send dialog creates no new draft. The API is mocked like the other
 * estimate specs; the backend contract is covered by the e2e suites in apps/core-api.
 */

const ORDER_ID = 'order-est-overrun-sent'
const ESTIMATES = `/api/workshop/orders/${ORDER_ID}/estimates`
const REVISIONS = `${ESTIMATES}/revisions`
const COMMUNICATIONS = `/api/workshop/orders/${ORDER_ID}/communications`
const SENT_AT = '2026-10-10T08:05:00.000Z'
const VALID_UNTIL = '2026-10-24T08:05:00.000Z'

const WARNING = {
  total_over_threshold: true,
  new_work_lines: false,
  approved_total_gross: '331.20',
  current_total_gross: '456.00',
  threshold_pct: '15.00',
  new_line_count: 0,
  detected_at: '2026-10-12T08:00:00.000Z',
  notified_at: null,
  notified_channel: null,
  notified_amount_gross: null,
  customer_reaction: null,
  note: null,
  requires_customer_notice: true,
}

function version(id: string, number: number, status: 'APPROVED' | 'SENT', gross: string) {
  return {
    id,
    version: number,
    status,
    sent_at: SENT_AT,
    valid_from: SENT_AT,
    valid_until: VALID_UNTIL,
    total_net: '0.00',
    total_tax: '0.00',
    total_gross: gross,
    snapshot_sha256: 'b'.repeat(64),
    legal_text_version: 'kv-legal-de-v1',
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
    approval: null,
  }
}

/** Console errors, uncaught page errors and failed order/estimate responses of the flow (unmocked shell calls are not part of it). */
function trackFlowErrors(page: Page): string[] {
  const errors: string[] = []
  const isFlowUrl = (url: string) => new RegExp(`/api/workshop/orders/${ORDER_ID}(/estimates|/communications)?(\\?|$)`).test(url)
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const isResourceNoise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url)
    if (!isResourceNoise) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function mockOrder(
  page: Page,
  versions: ReturnType<typeof version>[],
  warning: Record<string, unknown> = WARNING,
): Promise<{ revisionCalls: () => number }> {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0779', status: 'IN_PROGRESS' })
  const customer = createMockCustomer()
  let revisionCalls = 0
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), (route) =>
    route.fulfill(
      json({
        data: [
          {
            id: 'est-overrun-sent',
            workshop_order_id: ORDER_ID,
            estimate_number: 'KV-2026-0005',
            year: 2026,
            created_at: '2026-10-10T08:00:00.000Z',
            versions,
            overrun_warning: warning,
            send_enabled: true,
            customer_send_blockers: [],
            overrun_threshold_pct: '15.00',
          },
        ],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(REVISIONS), async (route) => {
    revisionCalls += 1
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
  })
  await page.route(AutoCorePage.apiRouteMatcher(COMMUNICATIONS), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
  return { revisionCalls: () => revisionCalls }
}

test.describe('Workshop order: overrun banner after the revised estimate was sent', () => {
  for (const width of [1280, 375]) {
    test(`banner names the open version and offers no second revision (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = trackFlowErrors(page)
      const mock = await mockOrder(page, [version('v1', 1, 'APPROVED', '331.20'), version('v2', 2, 'SENT', '456.00')])
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const banner = page.getByTestId('estimate-overrun-banner')
      await expect(banner).toBeVisible()
      await expect(banner.getByTestId('estimate-overrun-pending')).toContainText('Version 2')
      await expect(banner.getByTestId('estimate-overrun-pending')).toContainText('456,00')
      await expect(banner.getByTestId('estimate-overrun-pending')).toContainText('Antwort des Kunden ausstehend')
      await expect(banner.getByRole('button', { name: 'Bestätigung erfassen' })).toBeVisible()
      await expect(banner.getByRole('button', { name: 'Überarbeiteten Kostenvoranschlag senden' })).toHaveCount(0)
      expect(mock.revisionCalls()).toBe(0)

      await banner.scrollIntoViewIfNeeded()
      await testInfo.attach(`overrun-banner-version-sent-pending-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('cancelling the revised-send dialog creates no new version', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    const mock = await mockOrder(page, [version('v1', 1, 'APPROVED', '331.20')])
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

    await page.getByRole('button', { name: 'Überarbeiteten Kostenvoranschlag senden' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Version 2 übergeben?')).toBeVisible()
    await testInfo.attach('overrun-revised-send-dialog-open-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(dialog).toHaveCount(0)
    expect(mock.revisionCalls()).toBe(0)
    await expect(page.getByTestId('estimate-version-2')).toHaveCount(0)
    await page.getByTestId('estimate-overrun-banner').scrollIntoViewIfNeeded()
    await testInfo.attach('overrun-revised-send-cancelled-no-draft-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  const SETTLED = {
    ...WARNING,
    notified_at: '2026-10-13T09:00:00.000Z',
    notified_channel: 'PHONE',
    notified_amount_gross: '456.00',
    customer_reaction: 'AGREED',
    requires_customer_notice: false,
  }
  const ROSE_AGAIN = { ...SETTLED, notified_amount_gross: '400.00', requires_customer_notice: true }

  /** Opens the order with the warning and checks that the banner, not the neutral line, is shown. */
  async function openBanner(page: Page, warning: Record<string, unknown>) {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockOrder(page, [version('v1', 1, 'APPROVED', '331.20')], warning)
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    const banner = page.getByTestId('estimate-overrun-banner')
    await expect(banner).toBeVisible()
    await expect(page.getByTestId('estimate-overrun-settled')).toHaveCount(0)
    await banner.scrollIntoViewIfNeeded()
  }

  // AUT-2655: the card warns only while the customer still has to be told (or declined).
  for (const width of [1280, 375]) {
    test(`agreed to the current total shows only the neutral line (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await mockOrder(page, [version('v1', 1, 'APPROVED', '331.20')], SETTLED)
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

  test('declined keeps the warning (1280px)', async ({ page }, testInfo) => {
    await openBanner(page, { ...SETTLED, customer_reaction: 'DECLINED' })
    await testInfo.attach('overrun-declined-banner-stays-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a total that rose after the notice warns again (1280px)', async ({ page }, testInfo) => {
    await openBanner(page, ROSE_AGAIN)
    await testInfo.attach('overrun-rose-again-banner-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a customer not told yet gets the warning (1280px)', async ({ page }, testInfo) => {
    await openBanner(page, { ...WARNING, notified_at: null })
    await testInfo.attach('overrun-not-notified-banner-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
