import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-1227: lines of one order are approved together through batch-apply, one failed card keeps its reason. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const ORDER = {
  id: 'order-1',
  order_number: 'WO-2026-0001',
  customer_name: 'Erika Muster',
  vehicle_registration: 'W-12345X',
  vehicle_description: 'VW Golf',
}
const line = (id: string, description: string, type: 'LABOR' | 'PART', cents: number, tier = 'PROPOSE') => ({
  id,
  tenant_id: 'test-tenant',
  trace_id: `${id}-0000-0000-0000-000000000000`,
  action_type: 'workshop_order.add_line',
  tier,
  status: 'PENDING',
  created_by_agent: null,
  payload_json: { agent_id: 'service-agent', line_item: { description, type, quantity: 1, unit_price_cents: cents } },
  effective_summary: { target_type: 'WorkshopOrder', target_id: ORDER.id, amount_eur: cents / 100 },
  workshop_order_summary: ORDER,
  preview_json: null,
  decided_by: null,
  decided_at: null,
  reason: null,
  expires_at: '2026-12-30T12:00:00.000Z',
  created_at: '2026-12-01T12:00:00.000Z',
  updated_at: '2026-12-01T12:00:00.000Z',
})
const LABOR = line('11111111-1111-4111-8111-111111111111', 'Bremsbeläge vorne erneuern', 'LABOR', 19350)
const PART = line('22222222-2222-4222-8222-222222222222', 'Bremsbelagsatz VA', 'PART', 8990)
const HUMAN = line('33333333-3333-4333-8333-333333333333', 'Kulanzgutschrift', 'PART', 5000, 'HUMAN_ONLY')

type Outcome = 'applied' | { error: string }

async function mockSupervision(page: Page, initial: unknown[], outcomes: Record<string, Outcome>) {
  let pending = [...initial] as Array<{ id: string }>
  const batchBodies: string[][] = []
  const singleApprovals: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(
      json({
        data: pending.map((item) => ({
          kind: 'PENDING_APPROVAL',
          entity_id: item.id,
          site_id: 'test-site',
          reason: 'AGENT_PROPOSAL_PENDING',
          created_at: '2026-12-01T12:00:00.000Z',
          due_at: null,
          record_link: '/agent/supervision',
          allowed_action: 'APPROVE_REJECT',
        })),
        next_cursor: null,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) =>
    route.fulfill(json({ data: pending })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/batch-apply'), async (route) => {
    const ids: string[] = route.request().postDataJSON().ids
    batchBodies.push(ids)
    const results = ids.map((id) => {
      const outcome = outcomes[id] ?? 'applied'
      return outcome === 'applied' ? { id, status: 'applied' } : { id, status: 'failed', error: outcome.error }
    })
    // Like the backend: a failed proposal becomes FAILED and no longer shows up as PENDING,
    // except a stale target (order changed meanwhile), which stays PENDING (AUT-2220).
    const leavesPending = (result: { status: string; error?: string }) =>
      result.status === 'applied' || !/Order changed since the proposal was made/i.test(result.error ?? '')
    pending = pending.filter((item) => !results.some((result) => result.id === item.id && leavesPending(result)))
    await route.fulfill(json({ results }))
  })
  await page.route(/\/api\/agent-proposals\/[^/]+\/approve$/, async (route) => {
    singleApprovals.push(route.request().url())
    await route.fulfill(json({}))
  })
  return { batchBodies, singleApprovals }
}

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function open(page: Page) {
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
  await expect(page.getByTestId('approvals-tab')).toBeVisible()
}

test.describe('Agent supervision bulk approval (AUT-1227)', () => {
  test('WHEN two lines of one order are open THEN one group with sum; Alle genehmigen sends one batch-apply', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = watchErrors(page)
    const mocks = await mockSupervision(page, [LABOR, PART], {})
    await open(page)

    const group = page.getByTestId('proposal-group-order-1')
    await expect(group).toBeVisible()
    await expect(page.getByTestId('proposal-group-header-order-1')).toContainText('WO-2026-0001')
    await expect(page.getByTestId('proposal-group-header-order-1')).toContainText('Erika Muster')
    await expect(page.getByTestId('proposal-group-total-order-1')).toContainText('283,40')
    await expect(group.getByTestId(`proposal-card-${LABOR.id}`)).toBeVisible()
    await expect(group.getByTestId(`proposal-card-${PART.id}`)).toBeVisible()
    await testInfo.attach('batch-group-sum-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('approve-group-order-1').click()

    await expect(page.getByTestId('approvals-empty-state')).toBeVisible()
    expect(mocks.batchBodies).toEqual([[LABOR.id, PART.id]])
    expect(mocks.singleApprovals).toEqual([])
    await testInfo.attach('batch-group-approved-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN one line fails THEN the card stays with its reason, HUMAN_ONLY is not selectable (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = watchErrors(page)
    const mocks = await mockSupervision(page, [LABOR, PART, HUMAN], { [PART.id]: { error: 'Proposal is in status EXECUTED and cannot be approved' } })
    await open(page)

    await expect(page.getByTestId(`select-${HUMAN.id}`)).toHaveCount(0)
    await expect(page.getByTestId(`proposal-card-${HUMAN.id}`)).toBeVisible()
    await expect(page.getByTestId('approve-group-order-1')).toContainText('(2)')
    await expectNoPageScroll(page)
    expect(await controlsShorterThan44(page.getByTestId('approvals-tab')), 'controls under 44px').toEqual([])
    await page.getByTestId(`proposal-card-${HUMAN.id}`).scrollIntoViewIfNeeded()
    await testInfo.attach('batch-group-human-only-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId(`select-${LABOR.id}`).check()
    await page.getByTestId(`select-${PART.id}`).check()
    await expect(page.getByTestId('batch-selection-bar')).toContainText('2 ausgewählt')
    await expectNoPageScroll(page)
    await page.getByTestId('batch-approve-selected').click()

    await expect(page.getByTestId(`batch-failure-${PART.id}`)).toContainText(DE_AGENT.approvals.batch.reasonNotPending)
    await expect(page.getByTestId(`proposal-card-${LABOR.id}`)).toHaveCount(0)
    await expect(page.getByTestId(`proposal-card-${PART.id}`)).toBeVisible()
    await expect(page.getByTestId('batch-selection-bar')).toHaveCount(0)
    await expect(page.getByTestId(`select-${PART.id}`)).toHaveCount(0)
    expect(mocks.batchBodies).toEqual([[LABOR.id, PART.id]])
    expect(await controlsShorterThan44(page.getByTestId('approvals-tab')), 'controls under 44px').toEqual([])
    await page.getByTestId(`batch-failure-${PART.id}`).scrollIntoViewIfNeeded()
    await testInfo.attach('batch-partial-failure-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    // The 4xx-free flow: the failure is a result entry of a 200 answer, not a network error.
    expect(errors).toEqual([])
  })

  test('WHEN work and part of the same task are open THEN Alle genehmigen reports 2 genehmigt (AUT-2220)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = watchErrors(page)
    const mocks = await mockSupervision(page, [LABOR, PART], {})
    await open(page)

    await page.getByTestId('approve-group-order-1').click()

    await expect(page.getByTestId('approvals-empty-state')).toBeVisible()
    expect(mocks.batchBodies).toEqual([[LABOR.id, PART.id]])
    await expect(page.getByText('2 genehmigt, 0 fehlgeschlagen')).toBeVisible()
    await testInfo.attach('batch-same-task-two-approved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the order changed meanwhile THEN the card shows the stale hint and stays decidable (AUT-2220)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = watchErrors(page)
    await mockSupervision(page, [LABOR, PART], {
      [PART.id]: { error: 'Order changed since the proposal was made; please review' },
    })
    await open(page)

    await page.getByTestId('approve-group-order-1').click()

    await expect(page.getByTestId(`batch-failure-${PART.id}`)).toContainText(DE_AGENT.approvals.batch.reasonStale)
    await expect(page.getByTestId(`proposal-card-${PART.id}`)).toBeVisible()
    await expect(page.getByTestId(`approve-btn-${PART.id}`)).toBeEnabled()
    await expect(page.getByTestId(`reject-btn-${PART.id}`)).toBeEnabled()
    await expect(page.getByText('1 genehmigt, 1 fehlgeschlagen')).toBeHidden({ timeout: 15_000 })
    await expectNoPageScroll(page)
    expect(await controlsShorterThan44(page.getByTestId(`proposal-card-${PART.id}`)), 'controls under 44px').toEqual([])
    const card = page.getByTestId(`proposal-card-${PART.id}`)
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('batch-stale-hint-decidable-de-375', { body: await card.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN lines are open THEN Cmd+K offers the bulk approval of the order', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const mocks = await mockSupervision(page, [LABOR, PART], {})
    await open(page)

    await page.keyboard.press('ControlOrMeta+k')
    const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
    await expect(input).toBeVisible()
    await input.fill('genehmigen')
    const option = page.getByRole('option', { name: new RegExp(DE_AGENT.approvals.batch.approveAction) })
    await expect(option.first()).toBeVisible()
    await testInfo.attach('batch-cmdk-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await option.first().click()
    await page.getByRole('option', { name: /WO-2026-0001/ }).first().click()

    await expect(page.getByTestId('approvals-empty-state')).toBeVisible()
    expect(mocks.batchBodies).toEqual([[LABOR.id, PART.id]])
  })
})
