import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

/** AUT-1932: a draft estimate without lines cannot be sent; the card says why and jumps to task capture. */

const ORDER_ID = 'order-est-no-lines'
const FLOW_URL = new RegExp(`/api/(workshop/(orders/${ORDER_ID}|estimates)|customers)`)

/** Console errors, page errors, failed requests and >= 400 responses of this flow's endpoints. */
function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    if (FLOW_URL.test(request.url())) errors.push(`requestfailed: ${request.url()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && FLOW_URL.test(response.url())) errors.push(`${response.status()}: ${response.url()}`)
  })
  return errors
}

const VERSION_DETAIL = /\/api\/workshop\/estimates\/([^/?]+)(\?.*)?$/

const draftSummary = {
  id: 'v1',
  version: 1,
  status: 'DRAFT',
  sent_at: null,
  valid_from: null,
  valid_until: null,
  total_net: null,
  total_tax: null,
  total_gross: null,
  snapshot_sha256: null,
  legal_text_version: null,
  retain_until: null,
  legal_hold: false,
  pdf_generated_at: null,
  pdf_generation_error: null,
  approval: null,
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 375, height: 800 },
]) {
  test(`draft without lines: send disabled with reason at ${viewport.width}px`, async ({ page }, testInfo) => {
    const problems = collectFlowErrors(page)
    await page.setViewportSize(viewport)
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0011', status: 'INTAKE', tasks: [] })
    const customer = createMockCustomer()
    const detail = {
      ...draftSummary,
      estimate_id: 'est-1',
      estimate_number: 'KV-2026-0006',
      workshop_order_id: ORDER_ID,
      draft_preview: { lines: [], totals: { total_net: '0.00', total_tax: '0.00', total_gross: '0.00' } },
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'est-1',
              workshop_order_id: ORDER_ID,
              estimate_number: 'KV-2026-0006',
              year: 2026,
              created_at: '2026-10-10T08:00:00.000Z',
              versions: [draftSummary],
              overrun_warning: null,
              send_enabled: true,
              overrun_threshold_pct: '15.00',
            },
          ],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill({ json: null }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(customer) }),
    )
    await page.route(VERSION_DETAIL, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) }),
    )

    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

    const hint = page.getByTestId('estimate-no-lines-hint')
    await expect(hint).toContainText('Zuerst Arbeit oder Teile erfassen')
    await expect(page.getByRole('button', { name: 'An Kunden senden' })).toBeDisabled()
    await hint.scrollIntoViewIfNeeded()
    await testInfo.attach(`estimate-no-lines-send-disabled-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await hint.getByRole('button', { name: 'Zur Erfassung' }).click()
    await expect(page.locator('#order-new-task-input')).toBeFocused()
    expect(problems).toEqual([])
  })
}
