import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { agentProposal, watchErrors, type ProposalFixture } from './helpers/agent-proposals'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2797: manual-only proposals link to their record and can be marked as done (the two audit seed proposals). */
type Fixture = Omit<ProposalFixture, 'status' | 'decided_by' | 'decided_at'> & {
  status: string
  decided_by: string | null
  decided_at: string | null
  decided_by_name?: string
  subject_context?: Record<string, { id: string; label: string }>
}

const finalize = (): Fixture => ({
  ...agentProposal('finalize', {
    actionType: 'invoice.finalize',
    tier: 'HUMAN_ONLY',
    payload: { workshop_order_id: 'wo-65', reason: 'Auftrag abgeschlossen' },
    order: { order_number: 'WO-2026-0065' },
  }),
  subject_context: { invoice: { id: 'inv-65', label: 'RE-D-65' } },
})

const refund = (): Fixture => ({
  ...agentProposal('refund', {
    actionType: 'payment.refund_customer',
    tier: 'HUMAN_ONLY',
    payload: { customer_id: 'c-2', amount_cents: 4500, reason: 'Doppelt bezahlte Rechnung' },
    order: null,
  }),
  subject_context: { customer: { id: 'c-2', label: 'Moser Karl' } },
})

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** A stateful stub: completing a proposal moves it out of the pending inbox into the history. */
async function open(page: Page, proposals: Fixture[], refusal?: () => void) {
  const posted: string[] = []
  const pending = () => proposals.filter((item) => item.status === 'PENDING')
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(
      json({
        data: pending().map((item) => ({ kind: 'PENDING_APPROVAL', entity_id: item.id, site_id: 'site-wien', reason: 'AGENT_PROPOSAL_PENDING', created_at: item.created_at, due_at: null, record_link: '/agent/supervision', allowed_action: 'APPROVE_REJECT' })),
        next_cursor: null,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => {
    const status = new URL(route.request().url()).searchParams.get('status')
    return route.fulfill(json({ data: status === 'PENDING' ? pending() : proposals }))
  })
  await page.route('**/api/agent-proposals/*/complete-manually', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!
    posted.push(id)
    const item = proposals.find((candidate) => candidate.id === id)!
    if (refusal) {
      refusal()
      return route.fulfill(json({ message: 'Proposal is in status REJECTED' }, 409))
    }
    Object.assign(item, { status: 'EXECUTED', decided_by: 'u-1', decided_by_name: 'Werner Leiter', decided_at: new Date().toISOString() })
    return route.fulfill(json(item))
  })
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
  return posted
}

for (const [label, width] of [['375', 375], ['1280', 1280]] as const) {
  test(`WHEN the two manual-only proposals are open THEN each links to its record and offers "Als erledigt markieren" (${label})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = watchErrors(page)
    await open(page, [finalize(), refund()])

    await expect(page.getByTestId('manual-target-finalize')).toHaveAttribute('href', '/sales/invoices/inv-65')
    await expect(page.getByTestId('manual-target-finalize')).toContainText(DE_AGENT.approvals.manualTarget.invoice)
    await expect(page.getByTestId('manual-target-refund')).toHaveAttribute('href', '/customers/c-2')
    await expect(page.getByTestId('manual-target-refund')).toContainText(DE_AGENT.approvals.manualTarget.customer)
    for (const id of ['finalize', 'refund']) {
      await expect(page.getByTestId(`approve-btn-${id}`)).toHaveCount(0)
      await expect(page.getByTestId(`complete-btn-${id}`)).toHaveText(DE_AGENT.approvals.complete)
      if (width === 375) {
        for (const control of ['manual-target', 'complete-btn', 'reject-btn']) {
          const box = await page.getByTestId(`${control}-${id}`).boundingBox()
          expect(box!.height, `${control}-${id}`).toBeGreaterThanOrEqual(44)
        }
      }
    }
    // The former button-like "Manuell durchführen" label is gone.
    await expect(page.getByText('Manuell durchführen', { exact: true })).toHaveCount(0)
    await expectNoPageScroll(page)
    await testInfo.attach(`manual-proposals-actions-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN a manual-only proposal is marked done THEN it leaves the inbox and the history names person and time', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const errors = watchErrors(page)
  const posted = await open(page, [finalize(), refund()])

  await page.getByTestId('complete-btn-refund').click()
  await expect(page.getByText(DE_AGENT.approvals.completeSuccess)).toBeVisible()
  await expect(page.getByTestId('proposal-card-refund')).toHaveCount(0)
  expect(posted).toEqual(['refund'])

  await page.getByTestId('filter-all-btn').click()
  await expect(page.getByTestId('completed-by-refund')).toContainText(/Manuell erledigt von Werner Leiter am \d/)
  await expect(page.getByTestId('complete-btn-refund')).toHaveCount(0)
  await expect(page.getByTestId('proposal-card-refund').getByText(DE_AGENT.approvals.humanOnlyNotice)).toHaveCount(0)
  await testInfo.attach('manual-proposal-done-history-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN the last manual-only proposal is marked done THEN the inbox shows its empty state', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 })
  const errors = watchErrors(page)
  await open(page, [refund()])

  await page.getByTestId('complete-btn-refund').click()
  await expect(page.getByTestId('approvals-empty-state')).toBeVisible()
  await testInfo.attach('manual-proposal-done-empty-inbox-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN marking as done is refused because someone rejected it THEN a toast says so', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 })
  const item = refund()
  await open(page, [item], () => Object.assign(item, { status: 'REJECTED', decided_by_name: 'Erika Muster' }))

  await page.getByTestId('complete-btn-refund').click()
  await expect(page.getByText('Bereits abgelehnt von Erika Muster')).toBeVisible()
  await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
  await expect(page.locator('[data-sonner-toast]')).toBeInViewport({ ratio: 1 })
  await testInfo.attach('manual-proposal-done-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
