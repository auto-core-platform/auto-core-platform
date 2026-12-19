import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ORDER_ID, agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'

/** AUT-2787: a refused single decision reloads the list and the toast says what happened. */
const payload = {
  agent_id: 'workshop-agent',
  workshop_order_id: ORDER_ID,
  line_item: { type: 'PART', item_no: 'ZZ-1', description: 'Wischerblatt', quantity: 1, unit_price_cents: 990 },
}

/** The pending list and triage only hold PENDING rows; a lookup by id without status returns the decided row. */
async function serveRows(page: Page, rows: () => ProposalFixture[]) {
  await page.unroute(AutoCorePage.apiRouteMatcher('/api/agent-proposals'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => {
    const status = new URL(route.request().url()).searchParams.get('status')
    const data = rows().filter((row) => !status || row.status === status)
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
  })
}

const toastWith = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text })

const refuse = (page: Page, action: 'approve' | 'reject', status: number, message: string) =>
  page.route(AutoCorePage.apiRouteMatcher(`/api/agent-proposals/p1/${action}`), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ statusCode: status, message }) }),
  )

const expectedErrors = (errors: string[]) => errors.filter((error) => !/^(400|409|422|500) \S+\/p1\/(approve|reject)$|Failed to load resource: the server responded with a status of (400|409|422|500)/.test(error))

type Case = {
  name: string
  action: 'approve' | 'reject'
  status: number
  message: string
  settled: Record<string, unknown>
  toast: string
  attachment: string
}

const CASES: Case[] = [
  {
    name: 'someone else rejected the proposal and I approve THEN the toast names person and reason',
    action: 'approve',
    status: 409,
    message: 'Proposal is not pending',
    settled: { status: 'REJECTED', decided_by_name: 'Erika Muster', reason: 'Kunde hat abgesagt' },
    toast: 'Bereits abgelehnt von Erika Muster – Grund: Kunde hat abgesagt',
    attachment: 'failed-approve-already-rejected-de-375',
  },
  {
    name: 'the proposal expired while the page is open and I approve THEN the toast names the expiry',
    action: 'approve',
    status: 422,
    message: 'Proposal expired',
    settled: { status: 'EXPIRED' },
    toast: 'Abgelaufen am',
    attachment: 'failed-approve-expired-de-375',
  },
  {
    name: 'approving hits a server error THEN the toast says the execution failed, not that customer data changed',
    action: 'approve',
    status: 500,
    message: 'Internal server error',
    settled: { status: 'FAILED', reason: 'Internal server error' },
    toast: 'Ausführung fehlgeschlagen',
    attachment: 'failed-approve-server-error-de-375',
  },
  {
    name: 'no automatic execution is possible (400) THEN the toast says the execution failed',
    action: 'approve',
    status: 400,
    message: 'Unsupported action type for automatic execution: customer_update',
    settled: { status: 'FAILED', reason: 'Unsupported action type for automatic execution: customer_update' },
    toast: 'Ausführung fehlgeschlagen',
    attachment: 'failed-approve-not-automatic-de-375',
  },
  {
    name: 'the proposal was already approved and I reject THEN the dialog closes and the toast names the decision',
    action: 'reject',
    status: 409,
    message: 'Proposal is not pending',
    settled: { status: 'APPROVED', decided_by_name: 'Max Meister' },
    toast: 'Bereits genehmigt von Max Meister',
    attachment: 'failed-reject-already-approved-de-375',
  },
]

for (const c of CASES) {
  test(`WHEN ${c.name} AND the card leaves "Nur ausstehend"`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = watchErrors(page)
    let row: ProposalFixture = agentProposal('p1', { payload })
    await openSupervision(page, () => [row].filter((r) => r.status === 'PENDING'))
    await serveRows(page, () => [row])
    await refuse(page, c.action, c.status, c.message)
    row = { ...row, ...c.settled }

    if (c.action === 'approve') {
      await page.getByTestId('approve-btn-p1').click()
    } else {
      await page.getByTestId('reject-btn-p1').click()
      await page.getByTestId('confirm-reject-btn').click()
    }

    const toast = toastWith(page, c.toast)
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-visible', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(page.getByTestId('approve-btn-p1')).toHaveCount(0)
    await expect(page.getByTestId('confirm-reject-btn')).toHaveCount(0)
    await testInfo.attach(c.attachment, { body: await page.screenshot(), contentType: 'image/png' })
    expect(expectedErrors(errors), 'console or network errors').toEqual([])
  })
}
