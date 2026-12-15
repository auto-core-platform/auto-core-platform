import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { ORDER_ID, agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-2323: a failed or conflicting proposal names its real reason, also after a reload; locked orders cannot be approved. */
const payload = (description: string) => ({
  agent_id: 'workshop-agent',
  workshop_order_id: ORDER_ID,
  line_item: { type: 'PART', item_no: 'ZZ-1', description, quantity: 1, unit_price_cents: 990 },
})
const INVOICED = 'AGENT_PROPOSAL_ORDER_INVOICED'
const reasons = DE_AGENT.approvals.reasons

test('WHEN a bulk approval fails for an invoiced order THEN the card names the invoiced reason and it stays after reload under "Alle Status"', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  const ok = agentProposal('ok-prop', { payload: payload('Bremsflüssigkeit') })
  const bad = agentProposal('bad-prop', { payload: payload('Wischerblatt') })
  let applied = false
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/batch-apply'), (route) => {
    applied = true
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        results: [
          { id: 'ok-prop', status: 'applied' },
          { id: 'bad-prop', status: 'failed', error: 'Workshop order is already invoiced', error_code: INVOICED },
        ],
      }),
    })
  })
  await openSupervision(page, [ok, bad])

  await page.getByTestId(`approve-group-${ORDER_ID}`).click()

  const failure = page.getByTestId('batch-failure-bad-prop')
  await expect(failure).toContainText(reasons.AGENT_PROPOSAL_ORDER_INVOICED)
  await expect(failure).not.toContainText('einzeln prüfen')
  expect(applied).toBe(true)
  await failure.scrollIntoViewIfNeeded()
  await testInfo.attach('proposal-invoiced-reason-after-approve-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  const failedRow = { ...bad, status: 'FAILED', reason: 'Workshop order is already invoiced', reason_code: INVOICED }
  await page.unroute(AutoCorePage.apiRouteMatcher('/api/agent-proposals'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [failedRow] }) }),
  )
  await page.reload()
  await page.getByTestId('filter-all-btn').click()
  const stored = page.getByTestId('proposal-reason-bad-prop')
  await expect(stored).toContainText(reasons.AGENT_PROPOSAL_ORDER_INVOICED)
  await stored.scrollIntoViewIfNeeded()
  await expectNoPageScroll(page)
  await testInfo.attach('proposal-failed-reason-all-status-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN a pending proposal carries a stored conflict THEN the card keeps the hint after reload', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  const conflict = {
    ...agentProposal('conflict-prop', { payload: payload('Ölfilter') }),
    reason: 'Order changed since the proposal was made; please review',
    reason_code: 'AGENT_PROPOSAL_TARGET_CHANGED',
  }
  await openSupervision(page, [conflict])
  await page.reload()

  const note = page.getByTestId('proposal-reason-conflict-prop')
  await expect(note).toContainText(reasons.AGENT_PROPOSAL_TARGET_CHANGED)
  await expect(page.getByTestId('reject-btn-conflict-prop')).toBeEnabled()
  await note.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expectNoPageScroll(page)
  await testInfo.attach('proposal-pending-conflict-reason-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

for (const [label, width] of [['phone-375', 375], ['desktop-1280', 1280]] as const) {
  test(`WHEN the order is invoiced THEN the card is marked, not selectable, approve is disabled and reject works at ${label}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await openSupervision(page, [agentProposal('locked-prop', { payload: payload('Scheibenreiniger'), order: { is_locked: true } })])

    const card = page.getByTestId('proposal-card-locked-prop')
    await expect(card.getByTestId('locked-hint-locked-prop')).toContainText(DE_AGENT.approvals.lockedHint)
    await expect(card.getByTestId('select-locked-prop')).toHaveCount(0)
    await expect(card.getByTestId('approve-btn-locked-prop')).toBeDisabled()
    await expect(card.getByTestId('reject-btn-locked-prop')).toBeEnabled()
    await card.getByTestId('reject-btn-locked-prop').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await expectNoPageScroll(page)
    if (width < 640) expect(await controlsShorterThan44(card), 'controls under 44px').toEqual([])
    await testInfo.attach(`proposal-locked-order-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN a single approval of an invoiced order is refused THEN the toast names the plain-language reason', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/single-prop/approve'), (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ statusCode: 400, message: 'Workshop order is already invoiced' }),
    }),
  )
  await openSupervision(page, [agentProposal('single-prop', { payload: payload('Wischerblatt') })])

  await page.getByTestId('approve-btn-single-prop').click()

  const toast = page.locator('[data-sonner-toast]').filter({ hasText: reasons.AGENT_PROPOSAL_ORDER_INVOICED })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('data-visible', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
  await testInfo.attach('proposal-invoiced-reason-single-approve-de-375', { body: await toast.screenshot(), contentType: 'image/png' })
  expect(errors.filter((error) => !error.includes('400')), 'unexpected console or network errors').toEqual([])
})
