import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { DE_SETTINGS } from './helpers/de-settings'
import { openSupervision } from './helpers/agent-proposals'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2804: OWNER/ADMIN decide on a settings page what the assistant may propose. */
const text = DE_SETTINGS.assistant

const rule = (action_type: string, overrides: Record<string, unknown> = {}) => ({
  action_type,
  manual_only: false,
  tier: 'PROPOSE',
  enabled: false,
  conditions: {},
  ...overrides,
})

test('WHEN an owner follows the link from Agent supervision and allows an action THEN the rules page shows it as propose only', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  let rules = [
    rule('customer.create'),
    rule('workshop.booking_package'),
    rule('invoice.finalize', { manual_only: true, tier: 'HUMAN_ONLY', enabled: true }),
  ]
  await mockSettingsBootstrap(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-policy/rules'), (route) => route.fulfill({ json: { data: rules } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-policy/rules/customer.create'), async (route) => {
    rules = rules.map((item) => (item.action_type === 'customer.create' ? { ...item, enabled: true } : item))
    await route.fulfill({ json: rules[0] })
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await openSupervision(page, [])

  await page.getByRole('link', { name: DE_AGENT.header.rulesLink }).click()
  await expect(page).toHaveURL(/\/settings\/assistant$/)
  const row = page.getByTestId('agent-rule-customer.create')
  await expect(row.getByRole('radio', { name: text.off })).toBeChecked()
  // Before the click: the global toast that follows is not part of this page's layout.
  await expectNoPageScroll(page)
  await row.getByRole('radio', { name: text.propose }).click()

  await expect(page.getByText(text.saved)).toBeVisible()
  await expect(row.getByRole('radio', { name: text.propose })).toBeChecked()
  await expect(row.getByRole('radio', { name: text.propose })).toBeEnabled()
  // Without finished transitions the image can still show the old choice as selected.
  await testInfo.attach('agent-rules-allowed-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})
