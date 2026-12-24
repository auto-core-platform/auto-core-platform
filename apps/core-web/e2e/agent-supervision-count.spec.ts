import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { agentProposal, watchErrors } from './helpers/agent-proposals'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/** AUT-2803: open supervision entries show in the menu and on the dashboard, only for roles that may decide them. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const SUMMARY_PATH = '/api/agent-supervision/summary'

async function asRole(page: Page, role: 'SALES' | 'TECH') {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(json({
      userId: 'user-1', email: 'u@example.com', tenantId: 'tenant-1', activeRole: role, activeSiteId: 'site-1',
      defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
      memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
    })),
  )
  await ensureDefaultScopeContextHandshake(page)
}

/** Serves the summary from a mutable value and counts the requests. */
async function serveSummary(page: Page, current: () => { count: number; expires_today_count: number }) {
  const requests = { count: 0 }
  await page.route(AutoCorePage.apiRouteMatcher(SUMMARY_PATH), (route) => {
    requests.count += 1
    return route.fulfill(json(current()))
  })
  return requests
}

/** Below md the sidebar is a sheet; open it to reach the menu entry. */
async function openMenu(page: Page, width: number) {
  if (width < 768) await page.locator('[data-sidebar="trigger"]').first().click()
}

for (const width of [375, 1280]) {
  test.describe(`Open agent entries at ${width}px (AUT-2803)`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN entries are open THEN dashboard and menu show the number and the card links to the list', async ({ page }, testInfo) => {
      await asRole(page, 'SALES')
      await serveSummary(page, () => ({ count: 12, expires_today_count: 2 }))
      await page.goto('/')

      const card = page.getByTestId('agent-supervision-dashboard-summary')
      await expect(card).toContainText('12 Einträge warten auf Entscheidung')
      await expect(card).toContainText('2 laufen heute ab')
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`agent-count-dashboard-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await openMenu(page, width)
      const badge = page.getByTestId('agent-supervision-open-count')
      await expect(badge).toHaveText('12')
      await badge.scrollIntoViewIfNeeded()
      await testInfo.attach(`agent-count-menu-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN SALES approves an entry THEN the menu number drops without a reload and no request fails', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await asRole(page, 'SALES')
      let open = [agentProposal('prop-a'), agentProposal('prop-b')]
      await serveSummary(page, () => ({ count: open.length, expires_today_count: 0 }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
        route.fulfill(json({
          data: open.map((item) => ({ kind: 'PENDING_APPROVAL', entity_id: item.id, site_id: 'site-1', reason: 'AGENT_PROPOSAL_PENDING', created_at: item.created_at, due_at: null, record_link: '/agent/supervision', allowed_action: 'APPROVE_REJECT' })),
          next_cursor: null,
        })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: open })))
      await page.route(/\/api\/agent-proposals\/prop-a\/approve$/, (route) => {
        const decided = open[0]
        open = open.slice(1)
        return route.fulfill(json({ ...decided, status: 'EXECUTED' }))
      })
      await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
      await page.evaluate(() => { (window as unknown as { noReload?: boolean }).noReload = true })

      const badge = page.getByTestId('agent-supervision-open-count')
      await openMenu(page, width)
      await expect(badge).toHaveText('2')
      if (width < 768) await page.keyboard.press('Escape')

      await page.getByTestId('approve-btn-prop-a').click()
      await expect(page.getByTestId('proposal-card-prop-a')).toHaveCount(0)
      await openMenu(page, width)
      await expect(badge).toHaveText('1')
      expect(await page.evaluate(() => (window as unknown as { noReload?: boolean }).noReload)).toBe(true)
      expect(errors).toEqual([])
      await testInfo.attach(`agent-count-after-approve-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN TECH uses the app THEN no number is shown and the summary is not requested', async ({ page }, testInfo) => {
      await asRole(page, 'TECH')
      const requests = await serveSummary(page, () => ({ count: 3, expires_today_count: 0 }))
      await page.goto('/agent/supervision')

      await expect(page.getByRole('heading', { level: 2, name: 'Bürozugang eingeschränkt' })).toBeVisible()
      await expect(page.getByTestId('agent-supervision-open-count')).toHaveCount(0)
      expect(requests.count).toBe(0)
      await testInfo.attach(`agent-count-tech-none-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN nothing is open THEN the card says so and the menu has no number', async ({ page }, testInfo) => {
      await asRole(page, 'SALES')
      await serveSummary(page, () => ({ count: 0, expires_today_count: 0 }))
      await page.goto('/')

      const card = page.getByTestId('agent-supervision-dashboard-summary')
      await expect(card).toHaveText('Keine offenen Einträge')
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`agent-count-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await openMenu(page, width)
      await expect(page.locator('a[data-sidebar="menu-button"][href="/agent/supervision"]')).toBeVisible()
      await expect(page.getByTestId('agent-supervision-open-count')).toHaveCount(0)
    })

    test('WHEN the number cannot be loaded THEN the card offers a retry', async ({ page }, testInfo) => {
      await asRole(page, 'SALES')
      await page.route(AutoCorePage.apiRouteMatcher(SUMMARY_PATH), (route) => route.fulfill(json({ message: 'boom' }, 500)))
      await page.goto('/')

      const title = page.getByRole('link', { name: DE_AGENT.header.title })
      const card = page.locator('#main-content div.rounded-xl').filter({ has: title })
      await expect(card.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible({ timeout: 20_000 })
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`agent-count-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
