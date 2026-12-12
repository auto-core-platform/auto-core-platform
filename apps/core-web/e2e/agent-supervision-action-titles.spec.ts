import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2222: manual-only proposals get a plain-language title; invoice.finalize names its order. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const ORDER_ID = '6fd17060-0000-4000-8000-000000000049'

const proposal = (id: string, actionType: string, withOrder: boolean) => ({
  id,
  tenant_id: 'test-tenant',
  trace_id: `${id}-1111-1111-1111-111111111111`,
  action_type: actionType,
  tier: 'HUMAN_ONLY',
  status: 'PENDING',
  payload_json: withOrder ? { workshop_order_id: ORDER_ID, reason: 'Auftrag abgeschlossen' } : { reason: 'Zahlung eingegangen' },
  effective_summary: { target_type: withOrder ? 'WorkshopOrder' : null, target_id: withOrder ? ORDER_ID : null, amount_eur: null },
  workshop_order_summary: withOrder
    ? {
        id: ORDER_ID,
        order_number: 'WO-2026-0049',
        customer_id: null,
        customer_name: 'Max Mustermann',
        vehicle_id: null,
        vehicle_registration: 'G-12345AB',
        vehicle_description: '2018 VW Golf VII',
        site_name: 'Wien',
        in_active_site: true,
      }
    : null,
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) => route.fulfill(json({ data: proposals.map((item) => ({ kind: 'PENDING_APPROVAL', entity_id: item.id, site_id: 'site-graz', reason: 'AGENT_PROPOSAL_PENDING', created_at: item.created_at, due_at: null, record_link: '/agent/supervision', allowed_action: 'APPROVE_REJECT' })), next_cursor: null })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: proposals })))
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
}

for (const [label, width] of [['phone-375', 375], ['desktop-1280', 1280]] as const) {
  test(`WHEN an invoice.finalize proposal has an order THEN the title names it with customer and vehicle at ${label}`, { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await open(page, [proposal('fin-prop', 'invoice.finalize', true)])

    const card = page.getByTestId('proposal-card-fin-prop')
    await expect(page.getByTestId('proposal-title-fin-prop')).toHaveText('Rechnung zu WO-2026-0049 abschließen')
    await expect(card.getByText('Max Mustermann')).toBeVisible()
    await expect(card.getByText('2018 VW Golf VII · G-12345AB')).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach(`invoice-finalize-title-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN a payment.record proposal has no order THEN it shows a plain title, not Agent-Aktion', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await open(page, [proposal('pay-prop', 'payment.record', false)])

  await expect(page.getByTestId('proposal-title-pay-prop')).toHaveText('Zahlung erfassen')
  await testInfo.attach('payment-record-title-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})
