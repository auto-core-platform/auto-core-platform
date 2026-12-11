import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-2221: a proposal for an order of another site names the site and cannot be approved from here. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const ORDER_ID = '6fd17060-0000-4000-8000-000000000052'

const proposal = (id: string, site: { site_name: string; in_active_site: boolean }) => ({
  id,
  tenant_id: 'test-tenant',
  trace_id: `${id}-1111-1111-1111-111111111111`,
  action_type: 'workshop_order.add_line',
  tier: 'PROPOSE',
  status: 'PENDING',
  payload_json: {
    agent_id: 'workshop-agent',
    workshop_order_id: ORDER_ID,
    line_item: { type: 'PART', item_no: 'X', description: 'Bremsflüssigkeit DOT 4', quantity: 1, unit_price_cents: 1000 },
  },
  effective_summary: { target_type: 'WorkshopOrder', target_id: ORDER_ID, amount_eur: 10 },
  workshop_order_summary: {
    id: ORDER_ID,
    order_number: 'WO-2026-0052',
    customer_id: null,
    customer_name: 'Max Mustermann',
    vehicle_id: null,
    vehicle_registration: 'G-12345AB',
    vehicle_description: '2018 VW Golf VII',
    ...site,
  },
  preview_json: null,
  decided_by: null,
  decided_at: null,
  reason: null,
  expires_at: '2026-10-11T12:00:00.000Z',
  created_at: '2026-10-04T12:00:00.000Z',
  updated_at: '2026-10-04T12:00:00.000Z',
})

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

async function open(page: Page, proposals: ReturnType<typeof proposal>[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(json({ data: proposals.map((item) => ({ kind: 'PENDING_APPROVAL', entity_id: item.id, site_id: 'site-graz', reason: 'AGENT_PROPOSAL_PENDING', created_at: item.created_at, due_at: null, record_link: '/agent/supervision', allowed_action: 'APPROVE_REJECT' })), next_cursor: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: proposals })))
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
}

for (const [label, width] of [['phone-375', 375], ['desktop-1280', 1280]] as const) {
  test(`WHEN the order is in Graz and Wien is active THEN the card names the site and approve is disabled at ${label}`, { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await open(page, [proposal('graz-prop', { site_name: 'Graz', in_active_site: false })])

    const card = page.getByTestId('proposal-card-graz-prop')
    await expect(card.getByText('Graz', { exact: true })).toBeVisible()
    await expect(card.getByTestId('approve-btn-graz-prop')).toBeDisabled()
    await expect(card.getByTestId('other-site-hint-graz-prop')).toContainText('Graz')
    await expect(card.getByTestId('reject-btn-graz-prop')).toBeEnabled()
    await expect(card.getByTestId('select-graz-prop')).toHaveCount(0)
    await expectNoPageScroll(page)
    if (width < 640) expect(await controlsShorterThan44(card), 'controls under 44px').toEqual([])
    await testInfo.attach(`proposal-other-site-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN the order is in the active site THEN no site label shows and approve is enabled', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await open(page, [proposal('wien-prop', { site_name: 'Wien', in_active_site: true })])

  const card = page.getByTestId('proposal-card-wien-prop')
  await expect(card.getByTestId('approve-btn-wien-prop')).toBeEnabled()
  await expect(card.getByTestId('other-site-hint-wien-prop')).toHaveCount(0)
  await expect(card.getByText('Wien', { exact: true })).toHaveCount(0)
  await testInfo.attach('proposal-active-site-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})
