import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ORDER_ID, agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'

/** AUT-2787: a refused single decision reloads the list and the toast says what happened. */
const payload = {
  agent_id: 'workshop-agent',
  workshop_order_id: ORDER_ID,
  line_item: { type: 'PART', item_no: 'ZZ-1', description: 'Wischerblatt', quantity: 1, unit_price_cents: 990 },
}

const settle = (row: ProposalFixture, patch: Record<string, unknown>) => ({ ...row, ...patch })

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

const expectedErrors = (errors: string[]) => errors.filter((error) => !/^(409|422|500) \S+\/p1\/(approve|reject)$|Failed to load resource: the server responded with a status of (409|422|500)/.test(error))

test('WHEN someone else rejected the proposal and I approve THEN the toast names person and reason and the card leaves "Nur ausstehend"', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  let row: ProposalFixture = agentProposal('p1', { payload })
  await openSupervision(page, () => [row].filter((r) => r.status === 'PENDING'))
  await serveRows(page, () => [row])
  await refuse(page, 'approve', 409, 'Proposal is not pending')
  row = settle(row, { status: 'REJECTED', decided_by_name: 'Erika Muster', reason: 'Kunde hat abgesagt' })

  await page.getByTestId('approve-btn-p1').click()

  const toast = toastWith(page, 'Bereits abgelehnt von Erika Muster – Grund: Kunde hat abgesagt')
  await expect(toast).toBeVisible()
  await expect(page.getByTestId('approve-btn-p1')).toHaveCount(0)
  await testInfo.attach('failed-approve-already-rejected-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(expectedErrors(errors), 'console or network errors').toEqual([])
})

test('WHEN the proposal expired while the page is open and I approve THEN the toast names the expiry and the card disappears', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  let row: ProposalFixture = agentProposal('p1', { payload })
  await openSupervision(page, () => [row].filter((r) => r.status === 'PENDING'))
  await serveRows(page, () => [row])
  await refuse(page, 'approve', 422, 'Proposal expired')
  row = settle(row, { status: 'EXPIRED' })

  await page.getByTestId('approve-btn-p1').click()

  await expect(toastWith(page, 'Abgelaufen am')).toBeVisible()
  await expect(page.getByTestId('approve-btn-p1')).toHaveCount(0)
  await testInfo.attach('failed-approve-expired-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(expectedErrors(errors), 'console or network errors').toEqual([])
})

test('WHEN customer data changed and approving fails THEN the toast says so and the card leaves "Nur ausstehend"', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  let row: ProposalFixture = agentProposal('p1', { payload })
  await openSupervision(page, () => [row].filter((r) => r.status === 'PENDING'))
  await serveRows(page, () => [row])
  await refuse(page, 'approve', 500, 'Internal server error')
  row = settle(row, { status: 'FAILED' })

  await page.getByTestId('approve-btn-p1').click()

  await expect(toastWith(page, 'Kundendaten wurden inzwischen geändert')).toBeVisible()
  await expect(page.getByTestId('approve-btn-p1')).toHaveCount(0)
  await testInfo.attach('failed-approve-customer-changed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(expectedErrors(errors), 'console or network errors').toEqual([])
})

test('WHEN the proposal was already approved and I reject THEN the dialog closes and the toast names the decision', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  let row: ProposalFixture = agentProposal('p1', { payload })
  await openSupervision(page, () => [row].filter((r) => r.status === 'PENDING'))
  await serveRows(page, () => [row])
  await refuse(page, 'reject', 409, 'Proposal is not pending')
  row = settle(row, { status: 'APPROVED', decided_by_name: 'Max Meister' })

  await page.getByTestId('reject-btn-p1').click()
  await page.getByTestId('confirm-reject-btn').click()

  await expect(toastWith(page, 'Bereits genehmigt von Max Meister')).toBeVisible()
  await expect(page.getByTestId('confirm-reject-btn')).toHaveCount(0)
  await testInfo.attach('failed-reject-already-approved-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(expectedErrors(errors), 'console or network errors').toEqual([])
})
