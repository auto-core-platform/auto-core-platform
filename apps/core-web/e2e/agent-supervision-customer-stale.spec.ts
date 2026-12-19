import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

/** AUT-2788: approving a customer proposal after the phone changed names the conflict (nothing is written: backend unit test). */
const STALE = 'CUSTOMER_STALE_PROPOSAL'

test('WHEN the customer phone changed after the proposal THEN approving shows the DE conflict', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/stale-prop/approve'), (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ statusCode: 409, code: STALE, message: `${STALE}: the customer data changed since this proposal was created.` }),
    }),
  )
  const proposal = agentProposal('stale-prop', {
    actionType: 'customer.update',
    order: null,
    payload: { action: 'customer.update', customer_id: 'c-1', changes: { phone: '+43 664 9876543' }, before_digest: 'old' },
  })
  await openSupervision(page, [proposal])

  await page.getByTestId('approve-btn-stale-prop').click()

  const toast = page.locator('[data-sonner-toast]').filter({ hasText: deErrors[STALE] })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('data-visible', 'true')
  await testInfo.attach('customer-proposal-stale-conflict-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors.filter((error) => !error.startsWith('409 ') && !error.includes('409')), 'unexpected console or network errors').toEqual([])
})
