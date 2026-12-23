import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { ORDER_ID, agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'

/** AUT-2798: the API refuses a second decision with its own code; the UI says who decided and why. */
const payload = {
  agent_id: 'workshop-agent',
  workshop_order_id: ORDER_ID,
  line_item: { type: 'PART', item_no: 'ZZ-1', description: 'Wischerblatt', quantity: 1, unit_price_cents: 990 },
}

/** One proposal row shared by both people, like the database behind them. */
type Store = { row: ProposalFixture }

/** One person's page: the pending views hide a decided row, a lookup by id returns it. */
async function openAs(page: Page, name: string, store: Store) {
  await page.setViewportSize({ width: 375, height: 812 })
  await openSupervision(page, () => [store.row].filter((row) => row.status === 'PENDING'))
  await page.unroute(AutoCorePage.apiRouteMatcher('/api/agent-proposals'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => {
    const status = new URL(route.request().url()).searchParams.get('status')
    const data = [store.row].filter((row) => !status || row.status === status)
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/p1/reject'), (route) => {
    if (store.row.status !== 'PENDING') {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 409, code: 'AGENT_PROPOSAL_ALREADY_DECIDED', message: 'Proposal is already rejected by another user' }),
      })
    }
    const { reason } = route.request().postDataJSON() as { reason: string }
    store.row = { ...store.row, status: 'REJECTED', reason, decided_by_name: name } as unknown as ProposalFixture
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(store.row) })
  })
}

async function rejectWith(page: Page, reason: string) {
  await page.getByTestId('reject-btn-p1').click()
  await page.locator('#reject-reason').fill(reason)
  await page.getByTestId('confirm-reject-btn').click()
}

const toastWith = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text })

const unexpected = (errors: string[]) =>
  errors.filter((error) => !/^(409|422) \S+\/p1\/(approve|reject)$|Failed to load resource: the server responded with a status of (409|422)/.test(error))

test('WHEN two people reject with different reasons THEN the second learns who was first and sees no success', async ({ page, browser }, testInfo) => {
  const store: Store = { row: agentProposal('p1', { payload }) }
  const otherContext = await browser.newContext()
  const other = await otherContext.newPage()
  const errors = [watchErrors(page), watchErrors(other)]
  await openAs(page, 'Paula Erste', store)
  await openAs(other, 'Quirin Zweite', store)

  await rejectWith(page, 'Grund P')
  await expect(toastWith(page, 'Vorschlag abgelehnt')).toBeVisible()

  await rejectWith(other, 'Grund Q')
  const toast = toastWith(other, 'Bereits abgelehnt von Paula Erste – Grund: Grund P')
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
  await expect(toastWith(other, 'Vorschlag abgelehnt')).toHaveCount(0)
  await expect(other.getByTestId('reject-btn-p1')).toHaveCount(0)
  await testInfo.attach('second-rejection-de-375', { body: await other.screenshot(), contentType: 'image/png' })
  expect(unexpected(errors.flat()), 'console or network errors').toEqual([])
  await otherContext.close()
})

const CODE_CASES = [
  { code: 'AGENT_PROPOSAL_MANUAL_ONLY', status: 422, de: 'Nur manuell ausführbar.', en: 'Perform this action manually.', slug: 'manual-only' },
  { code: 'AGENT_PROPOSAL_EXPIRED', status: 422, de: 'Der Vorschlag ist abgelaufen.', en: 'The proposal has expired.', slug: 'expired' },
]

for (const c of CODE_CASES) {
  for (const language of ['de', 'en'] as const) {
    test(`WHEN approving is refused with ${c.code} THEN the toast shows the ${language} text`, async ({ page }, testInfo) => {
      await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, language] as const)
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = watchErrors(page)
      const row = agentProposal('p1', { payload })
      await openSupervision(page, [row])
      await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/p1/approve'), (route) =>
        route.fulfill({
          status: c.status,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: c.status, code: c.code, message: 'Refused' }),
        }),
      )

      await page.getByTestId('approve-btn-p1').click()

      const toast = toastWith(page, c[language])
      await expect(toast).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await testInfo.attach(`refused-${c.slug}-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(unexpected(errors), 'console or network errors').toEqual([])
    })
  }
}
