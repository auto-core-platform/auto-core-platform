import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-2719: order progress in the header and the "Über Freigabe" hint next to the footer total. */
const ORDER_ID = 'order-progress'
const SENT_AT = '2026-12-01T08:05:00.000Z'
const VALID_UNTIL = '2026-12-24T08:05:00.000Z'

function version(n: number, status: 'SENT' | 'DRAFT' | 'APPROVED') {
  const sent = status !== 'DRAFT'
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

function estimate(
  versions: ReturnType<typeof version>[],
  overrun: Record<string, unknown> | null = null,
  frame: { current_total_gross: string | null; deviation_pct: string | null; deviates: boolean } = { current_total_gross: null, deviation_pct: null, deviates: false },
) {
  return {
    id: 'est-head-1',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0004',
    year: 2026,
    created_at: '2026-12-01T08:00:00.000Z',
    versions,
    overrun_warning: overrun,
    ...frame,
    send_enabled: false,
    overrun_threshold_pct: '15.00',
  }
}

async function mockOrder(page: Page, estimates: ReturnType<typeof estimate>[], status: string) {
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
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0003', status })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, json: order }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, json: { data: estimates } }),
  )
  await page.route(/\/api\/workshop\/estimates\/v\d+(\?.*)?$/, (route) => route.fulfill({ status: 200, json: version(1, 'SENT') }))
}

const OVERRUN = {
  total_over_threshold: true,
  new_work_lines: false,
  approved_total_gross: '216.00',
  current_total_gross: '270.00',
  threshold_pct: '15.00',
  new_line_count: 0,
  detected_at: '2026-12-02T08:00:00.000Z',
  notified_at: null,
  notified_channel: null,
  notified_amount_gross: null,
  customer_reaction: null,
  note: null,
  requires_customer_notice: true,
}

const VIEWPORTS = [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]

test.describe('AUT-2719: order progress and overrun hint', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN the order is in progress THEN the header marks "In Bearbeitung" as the current step (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const errors = trackErrors(page)
      await mockOrder(page, [], 'IN_PROGRESS')
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const progress = page.getByRole('list', { name: 'Auftragsfortschritt' })
      await expect(progress.getByRole('listitem')).toHaveText(['Geplant', 'Annahme', 'In Bearbeitung', 'Abgeschlossen', 'Verrechnet'])
      await expect(progress.locator('[aria-current="step"]')).toHaveText('In Bearbeitung')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await testInfo.attach(`aut2719-order-progress-in-progress-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN the order is cancelled THEN the header shows no stepper', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockOrder(page, [], 'CANCELLED')
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await expect(page.getByRole('heading', { name: 'WO-2026-0003' })).toBeVisible()
    await expect(page.getByTestId('order-progress')).toHaveCount(0)
    await testInfo.attach('aut2719-order-progress-cancelled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  for (const viewport of VIEWPORTS) {
    test(`WHEN the order is above the approved amount and the customer is not told THEN the footer warns and billing stays enabled (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const errors = trackErrors(page)
      await mockOrder(page, [estimate([version(1, 'SENT')], OVERRUN)], 'COMPLETED')
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const footer = page.locator('#order-checkout')
      await expect(footer.getByTestId('checkout-overrun-hint')).toContainText('Über Freigabe')
      await expect(footer.getByTestId('checkout-overrun-hint')).toContainText('54,00')
      await expect(footer.getByRole('button', { name: /Abrechnung/ })).toBeEnabled()
      await testInfo.attach(`aut2719-footer-overrun-hint-de-${viewport.name}`, { body: await footer.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN the customer was told THEN the footer shows no hint', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const told = { ...OVERRUN, notified_at: '2026-12-03T08:00:00.000Z', notified_amount_gross: '270.00', requires_customer_notice: false }
    await mockOrder(page, [estimate([version(1, 'SENT')], told)], 'COMPLETED')
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    const footer = page.locator('#order-checkout')
    await expect(footer.getByRole('button', { name: /Abrechnung/ })).toBeVisible()
    await expect(footer.getByTestId('checkout-overrun-hint')).toHaveCount(0)
    await testInfo.attach('aut2719-footer-overrun-hint-notified-de-1280', { body: await footer.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  const approved = [version(1, 'APPROVED')]
  const FRAMES = [
    { name: 'under-threshold', frame: { current_total_gross: '226.80', deviation_pct: '5.0', deviates: false }, overrun: null, tone: 'neutral', text: '10,80' },
    { name: 'over-threshold', frame: { current_total_gross: '270.00', deviation_pct: '25.0', deviates: true }, overrun: OVERRUN, tone: 'warning', text: '54,00' },
    {
      name: 'customer-notified',
      frame: { current_total_gross: '270.00', deviation_pct: '25.0', deviates: false },
      overrun: { ...OVERRUN, notified_at: '2026-12-03T08:00:00.000Z', notified_amount_gross: '270.00', requires_customer_notice: false },
      tone: 'neutral',
      text: '54,00',
    },
  ]
  for (const viewport of VIEWPORTS) {
    for (const scenario of FRAMES) {
      test(`WHEN an estimate is approved and the order is ${scenario.name} THEN the Kostenrahmen shows ${scenario.tone} difference (${viewport.name})`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        const errors = trackErrors(page)
        await mockOrder(page, [estimate(approved, scenario.overrun, scenario.frame)], 'IN_PROGRESS')
        await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

        const frame = page.getByTestId('cost-frame')
        await expect(frame).toBeVisible()
        await expect(frame.getByTestId('cost-frame-approved')).toContainText('216,00')
        await expect(frame.getByTestId('cost-frame-current')).toContainText(scenario.frame.current_total_gross.replace('.', ','))
        await expect(frame.getByTestId('cost-frame-difference')).toContainText(scenario.text)
        await expect(frame.getByTestId('cost-frame-difference')).toHaveAttribute('data-tone', scenario.tone)
        await frame.scrollIntoViewIfNeeded()
        await testInfo.attach(`aut2719-cost-frame-${scenario.name}-de-${viewport.name}`, { body: await frame.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })
    }
  }

  test('WHEN no estimate is approved THEN the Kostenrahmen shows one line and no numbers', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockOrder(page, [estimate([version(1, 'SENT')])], 'IN_PROGRESS')
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    const none = page.getByTestId('cost-frame-none')
    await expect(none).toHaveText('Noch kein KVA freigegeben')
    await expect(page.getByTestId('cost-frame')).toHaveCount(0)
    await none.scrollIntoViewIfNeeded()
    await testInfo.attach('aut2719-cost-frame-no-approval-de-1280', { body: await none.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
