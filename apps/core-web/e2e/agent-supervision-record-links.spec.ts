import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-1226: order number, customer and vehicle on a proposal card link to their records in a new tab. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const ORDER_ID = '6fd17060-0000-4000-8000-000000000001'
const CUSTOMER_ID = '6fd17060-0000-4000-8000-000000000002'
const VEHICLE_ID = '6fd17060-0000-4000-8000-000000000003'

const proposal = (id: string, summary: Record<string, unknown> | null) => ({
  id,
  tenant_id: 'test-tenant',
  trace_id: `${id}-1111-1111-1111-111111111111`,
  action_type: 'workshop_order.add_line',
  tier: 'PROPOSE',
  status: 'PENDING',
  payload_json: { agent_id: 'workshop-agent', workshop_order_id: ORDER_ID },
  effective_summary: { target_type: 'WorkshopOrder', target_id: ORDER_ID, amount_eur: 100 },
  workshop_order_summary: summary,
  preview_json: null,
  decided_by: null,
  decided_at: null,
  reason: null,
  expires_at: '2026-10-11T12:00:00.000Z',
  created_at: '2026-10-04T12:00:00.000Z',
  updated_at: '2026-10-04T12:00:00.000Z',
})

const fullSummary = {
  id: ORDER_ID,
  order_number: 'WO-2026-0001',
  customer_id: CUSTOMER_ID,
  customer_name: 'Max Mustermann',
  vehicle_id: VEHICLE_ID,
  vehicle_registration: 'W-12345AB',
  vehicle_description: '2018 VW Golf VII',
}

/** Console errors, page errors and failed API responses seen during a test. */
function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function open(page: Page, proposals: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(json({ data: (proposals as Array<{ id: string; created_at: string }>).map((item) => ({ kind: 'PENDING_APPROVAL', entity_id: item.id, site_id: 'test-site', reason: 'AGENT_PROPOSAL_PENDING', created_at: item.created_at, due_at: null, record_link: '/agent/supervision', allowed_action: 'APPROVE_REJECT' })), next_cursor: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: proposals })))
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
}

for (const [label, width] of [['phone-375', 375], ['tablet-768', 768], ['desktop-1280', 1280]] as const) {
  test(`proposal card links order, customer and vehicle in a new tab at ${label}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await open(page, [proposal('wo-prop-1', fullSummary)])

    const card = page.getByTestId('proposal-card-wo-prop-1')
    const expected = [
      [`order-link-${ORDER_ID}`, `/workshop/orders/${ORDER_ID}`],
      [`customer-link-${ORDER_ID}`, `/customers/${CUSTOMER_ID}`],
      [`vehicle-link-${ORDER_ID}`, `/vehicles/${VEHICLE_ID}`],
    ] as const
    for (const [testId, href] of expected) {
      const link = card.getByTestId(testId)
      await expect(link).toHaveAttribute('href', href)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', 'noopener')
      if (width < 1024) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
    }
    await expectNoPageScroll(page)
    if (width < 640) expect(await controlsShorterThan44(card), 'controls under 44px').toEqual([])
    await testInfo.attach(`proposal-record-links-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('missing ids stay plain text and the empty summary shows fallbacks', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await open(page, [
    proposal('wo-prop-1', { ...fullSummary, customer_id: null, vehicle_id: null }),
    proposal('wo-prop-2', null),
  ])
  const first = page.getByTestId('proposal-card-wo-prop-1')
  await expect(first.getByTestId(`order-link-${ORDER_ID}`)).toBeVisible()
  await expect(first.getByTestId(`customer-link-${ORDER_ID}`)).toHaveCount(0)
  await expect(first.getByTestId(`vehicle-link-${ORDER_ID}`)).toHaveCount(0)
  await expect(first.getByText('Max Mustermann')).toBeVisible()
  const second = page.getByTestId('proposal-card-wo-prop-2')
  await expect(second.getByRole('link')).toHaveCount(0)
  await expect(second.getByText(DE_AGENT.approvals.orderNumberMissing)).toBeVisible()
  await testInfo.attach('proposal-record-links-missing-ids-de-375', { body: await first.screenshot(), contentType: 'image/png' })
  await second.scrollIntoViewIfNeeded()
  await testInfo.attach('proposal-record-links-empty-summary-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})
