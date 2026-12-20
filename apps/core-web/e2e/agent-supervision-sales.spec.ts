import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/**
 * AUT-2792: the service advisor (tenant role SALES) sees the supervision list of the own sites and decides.
 * Actions closed to SALES stay visible with a reason; TECH stays locked out.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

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

for (const width of [375, 1280]) {
  test.describe(`Agent supervision for the service advisor at ${width}px (AUT-2792)`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN SALES opens the list THEN own-site proposals show and approve and reject work', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await asRole(page, 'SALES')
      const proposals = [agentProposal('prop-own'), agentProposal('prop-mine', { actionType: 'customer.update', order: null })]
      const approved: string[] = []
      const rejected: string[] = []
      await page.route(/\/api\/agent-proposals\/[^/]+\/approve$/, (route) => {
        approved.push(route.request().url())
        return route.fulfill(json({ ...proposals[0], status: 'EXECUTED' }))
      })
      await page.route(/\/api\/agent-proposals\/[^/]+\/reject$/, (route) => {
        rejected.push(route.request().url())
        return route.fulfill(json({ ...proposals[1], status: 'REJECTED' }))
      })
      await openSupervision(page, proposals)

      await expect(page.getByTestId('proposal-card-prop-own')).toBeVisible()
      await expect(page.getByTestId('proposal-card-prop-mine')).toBeVisible()
      await expect(page.getByTestId('approve-btn-prop-own')).toBeEnabled()
      await testInfo.attach(`agent-supervision-sales-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByTestId('approve-btn-prop-own').click()
      await expect.poll(() => approved.length).toBe(1)
      await page.getByTestId('reject-btn-prop-mine').click()
      await page.getByTestId('confirm-reject-btn').click()
      await expect.poll(() => rejected.length).toBe(1)
      expect(errors).toEqual([])
    })

    test('WHEN the target action is closed to SALES THEN the card shows the reason and approve is disabled', async ({ page }, testInfo) => {
      await asRole(page, 'SALES')
      const blocked = { ...agentProposal('prop-closed', { actionType: 'decision.document_sort', order: null }), approval_blocked_code: 'AGENT_PROPOSAL_ACTION_NOT_PERMITTED' }
      await openSupervision(page, [blocked])

      await expect(page.getByTestId('proposal-card-prop-closed')).toBeVisible()
      await expect(page.getByTestId('role-blocked-hint-prop-closed')).toHaveText(DE_AGENT.approvals.roleBlockedHint)
      await expect(page.getByTestId('approve-btn-prop-closed')).toBeDisabled()
      await expect(page.getByTestId('reject-btn-prop-closed')).toBeEnabled()
      await testInfo.attach(`agent-supervision-sales-blocked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN TECH opens the route THEN it stays locked and no proposals are requested', async ({ page }, testInfo) => {
      await asRole(page, 'TECH')
      let proposalRequests = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => {
        proposalRequests += 1
        return route.fulfill(json({ code: 'FORBIDDEN_PERMISSION', message: 'Access denied.' }, 403))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
      await page.goto('/agent/supervision')

      await expect(page.getByRole('heading', { level: 2, name: 'Bürozugang eingeschränkt' })).toBeVisible()
      await expect(page.getByTestId('agent-supervision-page')).toHaveCount(0)
      expect(proposalRequests).toBe(0)
      await testInfo.attach(`agent-supervision-tech-locked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
