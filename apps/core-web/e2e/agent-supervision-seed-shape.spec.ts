import { test, expect } from '@playwright/test'
import { DE_AGENT } from './helpers/de-agent'
import { agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'

/**
 * AUT-2224: the proposals the UI audit seed creates (ui-audit-agent.ts) show up in "Nur ausstehend".
 * The API is mocked with the seed's proposal shapes; the seed itself is covered by its unit spec and
 * the CI job "UI Audit Seed (empty DB)".
 */
const WO03 = { id: 'order-wo-03', order_number: 'UIA-WO-03', customer_name: 'Pichler Anna', vehicle_registration: 'W-1234A', vehicle_description: 'Audi A4' }
const WO08 = { id: 'order-wo-08', order_number: 'UIA-WO-08', customer_name: 'Moser Karl', vehicle_registration: 'G-5678B', vehicle_description: 'Toyota Yaris' }

const addLine = (id: string, taskId: string, description: string, cents: number): ProposalFixture =>
  withOrder(
    agentProposal(id, {
      payload: { workshop_order_id: WO03.id, workshop_task_id: taskId, line_item: { type: 'PART', description, quantity: 1, unit_price_cents: cents } },
      order: WO03,
    }),
    WO03.id,
  )

/** The shared helper pins one order id; the seed has proposals for different orders. */
function withOrder(proposal: ProposalFixture, orderId: string): ProposalFixture {
  return {
    ...proposal,
    effective_summary: { ...proposal.effective_summary, target_id: orderId },
    workshop_order_summary: proposal.workshop_order_summary && { ...proposal.workshop_order_summary, id: orderId },
  }
}

const LINE_A = addLine('wo03-line-a', 'task-a', 'Bremsscheiben vorne', 17980)
const LINE_B = addLine('wo03-line-b', 'task-b', 'Prüfplakette Ersatz', 450)
const VEHICLE = agentProposal('vehicle-create', {
  actionType: 'vehicle.create',
  tier: 'HUMAN_ONLY',
  payload: { customer_id: 'c-1', make: 'Skoda', model: 'Kodiaq', plate: 'W 24224 A' },
  order: null,
})
const DISCOUNT = agentProposal('apply-discount', {
  actionType: 'sales_order.apply_discount',
  tier: 'HUMAN_ONLY',
  payload: { sales_order_id: 'so-1', discount_percent: 5, reason: 'Treuerabatt' },
  order: null,
})
const REFUND = agentProposal('refund-customer', {
  actionType: 'payment.refund_customer',
  tier: 'HUMAN_ONLY',
  payload: { customer_id: 'c-2', amount_cents: 4500, reason: 'Doppelt bezahlte Rechnung' },
  order: null,
})
const GRAZ = withOrder(
  agentProposal('graz-line', {
    payload: { workshop_order_id: WO08.id, line_item: { type: 'PART', description: 'Bremsflüssigkeit DOT 4', quantity: 1, unit_price_cents: 1490 } },
    order: { ...WO08, site_name: 'Graz', in_active_site: false },
  }),
  WO08.id,
)

test.describe('UI audit seed proposals in "Nur ausstehend" (AUT-2224)', () => {
  test('WHEN two lines of one order target different tasks THEN one group offers "Alle genehmigen (2)"', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = watchErrors(page)
    await openSupervision(page, [LINE_A, LINE_B])

    const group = page.getByTestId(`proposal-group-${WO03.id}`)
    await expect(group).toBeVisible()
    await expect(group.getByTestId(`proposal-card-${LINE_A.id}`)).toBeVisible()
    await expect(group.getByTestId(`proposal-card-${LINE_B.id}`)).toBeVisible()
    await expect(page.getByTestId(`approve-group-${WO03.id}`)).toHaveText(DE_AGENT.approvals.batch.approveGroup.replace('{{count}}', '2'))
    await testInfo.attach('seed-order-group-approve-all-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })

  test('WHEN tenant-wide proposals are open THEN vehicle, discount and refund are manual-only: no approve, discount shows "Nur manuell"', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = watchErrors(page)
    await openSupervision(page, [VEHICLE, DISCOUNT, REFUND])

    for (const proposal of [VEHICLE, DISCOUNT, REFUND]) {
      const card = page.getByTestId(`proposal-card-${proposal.id}`)
      await expect(card).toBeVisible()
      await expect(card.getByTestId(`other-site-hint-${proposal.id}`)).toHaveCount(0)
    }
    for (const proposal of [VEHICLE, DISCOUNT, REFUND]) {
      await expect(page.getByTestId(`approve-btn-${proposal.id}`)).toHaveCount(0)
      await expect(page.getByTestId(`select-${proposal.id}`)).toHaveCount(0)
      await expect(page.getByTestId(`proposal-card-${proposal.id}`).getByText(DE_AGENT.approvals.doManually)).toBeVisible()
    }
    await expect(page.getByTestId(`reject-btn-${DISCOUNT.id}`)).toBeEnabled()
    await expect(page.getByTestId(`reject-btn-${REFUND.id}`)).toBeEnabled()
    await testInfo.attach('seed-discount-manual-only-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })

  test('WHEN a proposal belongs to a Graz order THEN the card names Graz and approve is disabled', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = watchErrors(page)
    await openSupervision(page, [GRAZ])

    const card = page.getByTestId(`proposal-card-${GRAZ.id}`)
    await expect(card.getByTestId(`other-site-hint-${GRAZ.id}`)).toContainText('Graz')
    await expect(card.getByTestId(`approve-btn-${GRAZ.id}`)).toBeDisabled()
    await testInfo.attach('seed-graz-order-proposal-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
})
