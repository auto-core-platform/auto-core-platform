import { test, expect, type Page } from '@playwright/test'
import { ORDER_ID, agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-2802: approving a line raises the order above the estimate the customer has. The read model values
 * (estimate_impact, duplicates_order_line) are mocked; their computation is covered in apps/core-api.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

type Impact = { status: 'SENT' | 'APPROVED'; estimate_gross: string; new_gross: string; over_threshold: boolean }
const SENT: Impact = { status: 'SENT', estimate_gross: '502.08', new_gross: '723.24', over_threshold: false }
const APPROVED: Impact = { status: 'APPROVED', estimate_gross: '502.08', new_gross: '723.24', over_threshold: true }

function line(id: string, description: string, cents: number, impact: Impact | null, duplicate = false) {
  const proposal = agentProposal(id, {
    order: { order_number: 'WO-2026-0063' },
    payload: { line_item: { description, type: 'PART', quantity: 1, unit_price_cents: cents } },
  })
  return {
    ...proposal,
    workshop_order_summary: { ...proposal.workshop_order_summary!, estimate_impact: impact },
    effective_summary: { ...proposal.effective_summary, amount_eur: cents / 100 },
    duplicates_order_line: duplicate,
  }
}

const lines = (impact: Impact | null) => [
  line('11111111-1111-4111-8111-111111111111', 'Bremsscheiben', 17980, impact),
  line('22222222-2222-4222-8222-222222222222', 'Prüfplakette Ersatz', 450, impact, true),
]

/** Supervision with a batch-apply that empties the list, and the order page the follow-up leads to. */
async function open(page: Page, initial: ProposalFixture[]) {
  let pending = initial
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/batch-apply'), async (route) => {
    const ids: string[] = route.request().postDataJSON().ids
    pending = pending.filter((proposal) => !ids.includes(proposal.id))
    await route.fulfill(json({ results: ids.map((id) => ({ id, status: 'applied' })) }))
  })
  await openSupervision(page, () => pending)
}

async function mockOrderPage(page: Page) {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0063', status: 'IN_PROGRESS' })
  const customer = createMockCustomer()
  const revisions: string[] = []
  const estimates = `/api/workshop/orders/${ORDER_ID}/estimates`
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(estimates), (route) =>
    route.fulfill(
      json({
        data: [
          {
            id: 'est-impact',
            workshop_order_id: ORDER_ID,
            estimate_number: 'KV-2026-0063',
            year: 2026,
            created_at: '2026-10-10T08:00:00.000Z',
            versions: [
              {
                id: 'v1',
                version: 1,
                status: 'SENT',
                sent_at: '2026-10-10T08:05:00.000Z',
                valid_from: '2026-10-10T08:05:00.000Z',
                valid_until: null,
                total_net: '418.40',
                total_tax: '83.68',
                total_gross: '502.08',
                snapshot_sha256: 'b'.repeat(64),
                legal_text_version: 'kv-legal-de-v1',
                retain_until: null,
                legal_hold: false,
                pdf_generated_at: null,
                pdf_generation_error: null,
                approval: null,
              },
            ],
            overrun_warning: null,
            send_enabled: true,
            customer_send_blockers: [],
            overrun_threshold_pct: '10.00',
          },
        ],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`${estimates}/revisions`), async (route) => {
    revisions.push(route.request().method())
    await route.fulfill(json({}))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
  return { revisions }
}

const notice = (page: Page) => page.getByTestId(`estimate-impact-${ORDER_ID}`)

test.describe('Agent supervision shows what an approval does to the estimate (AUT-2802)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN the estimate awaits the customer THEN the group shows it, the new total and the duplicate line (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = watchErrors(page)
      await open(page, lines(SENT))

      await expect(notice(page)).toContainText(/KVA €\s502,08 wartet auf Kunden · neu €\s723,24 \(\+44\s?%\)/)
      await expect(notice(page)).not.toContainText('Überschreitung')
      await expect(page.getByTestId('duplicate-line-22222222-2222-4222-8222-222222222222')).toHaveText('Gleiche Position schon im Auftrag')
      await expect(page.getByTestId('duplicate-line-11111111-1111-4111-8111-111111111111')).toHaveCount(0)
      await expectNoPageScroll(page)
      await testInfo.attach(`estimate-impact-sent-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN both lines are approved THEN the toast leads to a new estimate version (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = watchErrors(page)
      const orderPage = await mockOrderPage(page)
      await open(page, lines(SENT))

      await page.getByTestId(`approve-group-${ORDER_ID}`).click()
      const followUp = page.locator('[data-sonner-toast]', { hasText: 'WO-2026-0063: KVA anpassen' })
      const action = followUp.getByRole('button', { name: 'Neue KVA-Version erstellen' })
      await expect(action).toBeVisible()
      expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
      await testInfo.attach(`estimate-follow-up-toast-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
      expect(errors).toEqual([])
      // The order page loads more than this flow mocks: from here on only script errors count.
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(error.message))

      await action.click()
      await expect(page).toHaveURL(new RegExp(`/work(shop/)?.*${ORDER_ID}`))
      await expect.poll(() => orderPage.revisions).toEqual(['POST'])
      await testInfo.attach(`estimate-follow-up-new-version-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
      expect(pageErrors).toEqual([])
    })
  }

  test('WHEN the approved estimate is exceeded THEN the group says so and the toast offers to inform the customer', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    const errors = watchErrors(page)
    await open(page, lines(APPROVED))

    await expect(notice(page)).toContainText(/KVA €\s502,08 bestätigt · neu €\s723,24/)
    await expect(notice(page)).toContainText('Überschreitung: Kunden informieren')
    await testInfo.attach('estimate-impact-approved-overrun-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    await page.getByTestId(`approve-group-${ORDER_ID}`).click()
    await expect(page.getByRole('button', { name: 'Kunden informieren' })).toBeVisible()
    await testInfo.attach('estimate-follow-up-inform-customer-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the order has no sent or approved estimate THEN there is no notice and no follow-up', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = watchErrors(page)
    await open(page, lines(null))

    await expect(page.getByTestId(`proposal-group-${ORDER_ID}`)).toBeVisible()
    await expect(notice(page)).toHaveCount(0)
    await page.getByTestId(`approve-group-${ORDER_ID}`).click()
    await expect(page.getByText('2 genehmigt, 0 fehlgeschlagen')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Neue KVA-Version erstellen' })).toHaveCount(0)
    await testInfo.attach('estimate-impact-none-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
