import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-1939: the order header shows the estimate number, version and state and jumps to the estimate card. */
const ORDER_ID = 'order-est-head'
const SENT_AT = '2026-12-01T08:05:00.000Z'
const VALID_UNTIL = '2026-12-24T08:05:00.000Z'

function version(n: number, status: 'SENT' | 'DRAFT') {
  const sent = status === 'SENT'
  return {
    id: `v${n}`,
    version: n,
    status,
    sent_at: sent ? SENT_AT : null,
    valid_from: sent ? SENT_AT : null,
    valid_until: sent ? VALID_UNTIL : null,
    total_net: null,
    total_tax: null,
    total_gross: sent ? '216.00' : null,
    snapshot_sha256: null,
    legal_text_version: null,
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
  }
}

function estimate(versions: ReturnType<typeof version>[]) {
  return {
    id: 'est-head-1',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0002',
    year: 2026,
    created_at: '2026-12-01T08:00:00.000Z',
    versions,
    overrun_warning: null,
    send_enabled: false,
    overrun_threshold_pct: '15.00',
  }
}

async function mockOrder(page: Page, estimates: ReturnType<typeof estimate>[]) {
  // Shell and side-panel reads this flow does not care about get an empty answer.
  const empty = { data: [] }
  const stubs: Array<[string | RegExp, unknown]> = [
    ['/api/me/sites', []],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    ['/api/settings/catalog-providers', empty],
    [/\/api\/vehicles\/[^/]+\/notices/, empty],
    ['/api/purchase-orders/capped-count', { count: 0, isCapped: false }],
    [`/api/workshop/orders/${ORDER_ID}/check-in`, null],
    [/\/api\/workshop-orders\/[^/]+\/(tyre-measurements|measurements)/, empty],
    ['/api/vehicles/pickerl-due', empty],
    ['/api/vehicle-stock/gewaehrleistung-due', empty],
  ]
  for (const [matcher, body] of stubs) {
    await page.route(AutoCorePage.apiRouteMatcher(matcher), (route) => route.fulfill({ status: 200, json: body }))
  }
  for (const matcher of [
    /\/api\/workshop-orders\/inspection-device-sources/,
    /\/api\/workshop\/orders\/[^/]+\/mechanic-findings/,
    /\/api\/finance\/settings/,
    /\/api\/vehicles\/[^/]+\/inspection-records/,
    /\/api\/tyre-sets\/by-vehicle\//,
    /\/api\/saved-views/,
    /\/api\/vehicles\/[^/]+(\?.*)?$/,
    /\/api\/workshop\/orders\/[^/]+\/communications/,
  ]) {
    await page.route(matcher, (route) => route.fulfill({ status: 200, json: { data: [] } }))
  }
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0003', status: 'INTAKE' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, json: order }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, json: { data: estimates } }),
  )
  await page.route(/\/api\/workshop\/estimates\/v\d+(\?.*)?$/, (route) => route.fulfill({ status: 200, json: version(2, 'SENT') }))
}

test.describe('AUT-1939: KVA state in the order header', () => {
  for (const viewport of [
    { name: '1280', width: 1280, height: 900 },
    { name: '375', width: 375, height: 812 },
  ]) {
    test(`WHEN an estimate exists THEN the header shows number, version, state and validity and the click jumps to the card (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const errors = trackErrors(page)
      await mockOrder(page, [estimate([version(1, 'SENT'), version(2, 'SENT')])])
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const badge = page.getByTestId('order-estimate-head-badge')
      await expect(badge).toContainText('KV-2026-0002')
      await expect(badge).toContainText('KVA v2')
      await expect(badge).toContainText('24.12.2026')
      expect((await badge.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`aut1939-estimate-head-badge-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await badge.click()
      await expect(page).toHaveURL(/#estimate-version-2$/)
      await expect(page.getByTestId('estimate-version-2')).toBeInViewport()
      await testInfo.attach(`aut1939-estimate-head-badge-jumped-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN no estimate exists THEN the header shows no estimate badge', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockOrder(page, [])
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await expect(page.getByRole('heading', { name: 'WO-2026-0003' })).toBeVisible()
    await expect(page.getByTestId('order-estimate-head-badge')).toHaveCount(0)
    await testInfo.attach('aut1939-estimate-head-badge-none-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
