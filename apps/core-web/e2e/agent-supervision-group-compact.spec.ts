import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2223: lines of one order group show the order context once, name each line in the title and stay compact on a phone. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const ORDER = {
  id: 'order-1',
  customer_id: 'cust-1',
  vehicle_id: 'veh-1',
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
const LABOR = line('11111111-1111-4111-8111-111111111111', 'Bremsscheiben wechseln', 'LABOR', 19350)
const PART = line('22222222-2222-4222-8222-222222222222', 'Bremsscheiben vorne', 'PART', 17980)
const FEE = line('44444444-4444-4444-8444-444444444444', 'Entsorgung Altteile', 'LABOR', 1500)

async function mockSupervision(page: Page, initial: unknown[]) {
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
      return { id, status: 'applied' }
    })
    pending = pending.filter((item) => !results.some((result) => result.id === item.id))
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


const LINES = [PART, LABOR, FEE]

test.describe('Agent supervision order group is compact (AUT-2223)', () => {
  for (const [width, height] of [[1280, 900], [390, 844]] as const) {
    test(`WHEN three lines of one order are open THEN context appears once, titles differ, group is compact (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const errors = watchErrors(page)
      await mockSupervision(page, LINES)
      await open(page)

      const group = page.getByTestId('proposal-group-order-1')
      await expect(group).toBeVisible()
      await expect(group.getByTestId('order-link-order-1')).toHaveCount(1)
      await expect(group.getByTestId('customer-link-order-1')).toHaveCount(1)
      await expect(group.getByTestId('vehicle-link-order-1')).toHaveCount(1)
      await expect(page.getByTestId('proposal-group-header-order-1').getByTestId('order-link-order-1')).toBeVisible()

      const titles = await group.locator('[data-testid^=proposal-title-]').allTextContents()
      expect(titles).toHaveLength(3)
      expect(new Set(titles).size).toBe(3)
      expect(titles.join('|')).toContain('Teil: Bremsscheiben vorne · ')
      expect(titles.join('|')).toContain('Arbeit: Bremsscheiben wechseln · ')
      expect(titles.join('|')).not.toContain('Position zu WO-2026-0001')

      await expectNoPageScroll(page)
      const box = await group.boundingBox()
      if (width === 390) expect(box!.height).toBeLessThanOrEqual(height * 1.5)
      await testInfo.attach(`order-group-compact-de-${width}`, { body: await group.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN a line is expanded THEN quantity, unit price and amount show as a list (390px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockSupervision(page, LINES)
    await open(page)

    await page.getByTestId(`toggle-preview-${PART.id}`).click()
    const lines = page.getByTestId(`proposed-lines-${PART.id}`)
    await expect(lines).toContainText('179,80')
    await expect(lines.locator('table')).toHaveCount(0)
    await expectNoPageScroll(page)
    await lines.scrollIntoViewIfNeeded()
    await testInfo.attach('order-group-line-details-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN only one line is open THEN the single card keeps order context and plain title', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockSupervision(page, [LABOR])
    await open(page)

    await expect(page.getByTestId(`proposal-title-${LABOR.id}`)).toHaveText('Position zu WO-2026-0001 hinzufügen')
    await expect(page.getByTestId('order-link-order-1')).toBeVisible()
    await expect(page.getByTestId(`proposed-lines-${LABOR.id}`).locator('table')).toBeVisible()
    await testInfo.attach('order-single-card-unchanged-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
