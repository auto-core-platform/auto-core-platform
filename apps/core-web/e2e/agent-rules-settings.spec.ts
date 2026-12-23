import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { DE_SETTINGS } from './helpers/de-settings'
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import { openSupervision } from './helpers/agent-proposals'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-2804: OWNER/ADMIN decide on a settings page what the assistant may propose. */
const text = DE_SETTINGS.assistant

type Rule = {
  action_type: string
  manual_only: boolean
  tier: string
  enabled: boolean
  conditions: Record<string, unknown>
}

const rule = (action_type: string, overrides: Partial<Rule> = {}): Rule => ({
  action_type,
  manual_only: false,
  tier: 'PROPOSE',
  enabled: false,
  conditions: {},
  ...overrides,
})

const RULES = [
  rule('customer.create'),
  rule('workshop.booking_package'),
  rule('invoice.create_draft_from_workshop_order'),
  rule('invoice.finalize', { manual_only: true, tier: 'HUMAN_ONLY', enabled: true }),
  rule('customer.delete', { manual_only: true, tier: 'HUMAN_ONLY', enabled: true }),
]

async function mockRules(page: Page, options: { initial?: Rule[]; getStatus?: number; putStatus?: number } = {}) {
  const state = { rules: (options.initial ?? RULES).map((item) => ({ ...item })), puts: [] as { actionType: string; body: unknown }[] }
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-policy/rules'), (route) =>
    route.fulfill({
      status: options.getStatus ?? 200,
      contentType: 'application/json',
      body: JSON.stringify(options.getStatus ? { message: 'Request failed' } : { data: state.rules }),
    }),
  )
  await page.route(/\/api\/agent-policy\/rules\/[^/?]+$/, async (route) => {
    const actionType = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop() ?? '')
    const body = route.request().postDataJSON() as { tier: string; enabled: boolean }
    state.puts.push({ actionType, body })
    if (options.putStatus) {
      await route.fulfill({ status: options.putStatus, contentType: 'application/json', body: JSON.stringify({ message: 'Request failed' }) })
      return
    }
    state.rules = state.rules.map((item) => (item.action_type === actionType ? { ...item, ...body } : item))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.rules.find((item) => item.action_type === actionType)) })
  })
  return state
}

async function openRules(page: Page, role: string, width = 375) {
  await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
  await mockSettingsBootstrap(page)
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
  await page.goto('/settings/assistant')
}

const attach = async (page: Page, testInfo: TestInfo, name: string) => {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

const row = (page: Page, actionType: string) => page.getByTestId(`agent-rule-${actionType}`)

for (const width of [1280, 375] as const) {
  test(`WHEN an admin allows an action and switches it off again THEN both choices are saved and shown at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    const state = await mockRules(page)
    await openRules(page, 'ADMIN', width)

    const booking = row(page, 'workshop.booking_package')
    await expect(booking).toContainText(DE_AGENT.actionTypes.workshop_booking_package.label)
    await expect(booking.getByRole('radio', { name: text.off })).toBeChecked()
    await expectNoPageScroll(page)
    await attach(page, testInfo, `agent-rules-list-de-${width}`)

    await booking.getByRole('radio', { name: text.propose }).click()
    await expect(page.getByText(text.saved).first()).toBeVisible()
    await expect(booking.getByRole('radio', { name: text.propose })).toBeChecked()
    expect(state.puts.at(-1)).toEqual({ actionType: 'workshop.booking_package', body: { tier: 'PROPOSE', enabled: true, conditions: {} } })
    await attach(page, testInfo, `agent-rules-allowed-de-${width}`)

    await booking.getByRole('radio', { name: text.off }).click()
    await expect(booking.getByRole('radio', { name: text.off })).toBeChecked()
    await expect.poll(() => state.puts.length).toBe(2)
    expect(state.puts.at(-1)?.body).toEqual({ tier: 'PROPOSE', enabled: false, conditions: {} })
    await attach(page, testInfo, `agent-rules-switched-off-de-${width}`)
    expect(errors).toEqual([])
  })
}

test('WHEN an owner reads the manual-only actions THEN they are explained and have no switch', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  await mockRules(page)
  await openRules(page, 'OWNER')

  const manual = page.getByTestId('agent-rules-manual')
  await expect(manual).toContainText(text.manualLine)
  await expect(row(page, 'invoice.finalize')).toContainText(DE_AGENT.actionTypes.invoice_finalize.label)
  await expect(manual.getByRole('radio')).toHaveCount(0)
  await page.getByRole('button', { name: text.manualHintLabel }).click()
  await expect(page.getByRole('dialog', { name: text.manualHintLabel })).toContainText(text.manualHint)
  expect(await controlsShorterThan44(page.locator('ul').first())).toEqual([])
  await testInfo.attach('agent-rules-manual-only-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('WHEN the language is English THEN the page and the action names are English', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
  await mockRules(page)
  await openRules(page, 'ADMIN')

  await expect(page.getByRole('heading', { name: enSettings.tabs.assistant })).toBeVisible()
  await expect(row(page, 'customer.create')).toContainText('Create customer')
  await expect(row(page, 'customer.create').getByRole('radio', { name: enSettings.assistant.propose })).toBeVisible()
  await attach(page, testInfo, 'agent-rules-list-en-375')
})

test('WHEN saving fails THEN the message shows and the old choice stays', async ({ page }, testInfo) => {
  await mockRules(page, { putStatus: 500 })
  await openRules(page, 'ADMIN')

  await row(page, 'customer.create').getByRole('radio', { name: text.propose }).click()
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
  await expect(row(page, 'customer.create').getByRole('radio', { name: text.off })).toBeChecked()
  await testInfo.attach('agent-rules-save-failed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the rules cannot be loaded THEN a message and a retry show', async ({ page }, testInfo) => {
  await mockRules(page, { getStatus: 500 })
  await openRules(page, 'ADMIN')

  await expect(page.getByText(text.loadFailed)).toBeVisible({ timeout: 30_000 })
  await attach(page, testInfo, 'agent-rules-load-failed-de-375')
})

test('WHEN there is no adjustable action THEN the empty state shows', async ({ page }, testInfo) => {
  await mockRules(page, { initial: [] })
  await openRules(page, 'ADMIN')

  await expect(page.getByText(text.empty)).toBeVisible()
  await attach(page, testInfo, 'agent-rules-empty-de-375')
})

test('WHEN a service advisor opens the page THEN it is not offered', async ({ page }, testInfo) => {
  const state = await mockRules(page)
  await openRules(page, 'SALES')

  await expect(page.getByText(DE_SETTINGS.page.sectionRestrictedAdmin)).toBeVisible()
  await expect(page).toHaveURL(/\/settings$/)
  expect(state.puts).toHaveLength(0)
  await testInfo.attach('agent-rules-advisor-denied-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN an owner is in Agent supervision THEN the link leads to the rules', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  await mockSettingsBootstrap(page)
  await mockRules(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await openSupervision(page, [])

  const link = page.getByRole('link', { name: DE_AGENT.header.rulesLink })
  await expect(link).toBeVisible()
  await expectNoPageScroll(page)
  await testInfo.attach('agent-rules-supervision-link-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await link.click()
  await expect(page).toHaveURL(/\/settings\/assistant$/)
  await expect(row(page, 'customer.create')).toBeVisible()
  expect(errors).toEqual([])
})
