import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockAgentProposal, createMockMarginRule } from './utils/mock-factories'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import { watchForErrors } from './utils/hr-employee-mocks'
import { DE_AGENT } from './helpers/de-agent'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const rules = [1, 2, 3].map((priority) => createMockMarginRule({ id: `rule-${priority}`, name: `Regel ${priority}`, priority }))
const proposals = [1, 2, 3].map((n) => createMockAgentProposal({ id: `prop-${n}` }))

async function mockSettings(page: Page) {
  await mockCommonSettingsApi(page)
  await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
    route.fulfill(json(route.request().url().includes('threshold') ? { thresholdPercent: 10 } : rules)),
  )
}

async function mockAgent(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) => route.fulfill(json({ data: proposals.map((item) => ({ kind: 'PENDING_APPROVAL', entity_id: item.id, site_id: 'test-site', reason: 'AGENT_PROPOSAL_PENDING', created_at: item.created_at, due_at: item.expires_at, record_link: '/agent/supervision', allowed_action: 'APPROVE_REJECT' })), next_cursor: null })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: proposals })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-actions'), (route) => route.fulfill(json({ data: [] })))
}

const pages = [
  {
    name: 'settings-margin-rules',
    path: '/settings/margin-rules',
    ready: (page: Page) => expect(page.getByRole('heading', { level: 1, name: deSettings.tabs.marginRules })).toBeVisible(),
    mock: mockSettings,
    // Table rows from 1280px up, cards below (AUT-2180).
    rows: (page: Page) => page.locator('tr, [data-testid="margin-rule-card"]').filter({ hasText: /Regel \d/ }),
    label: deSettings.marginRules.activeRules.infoAria,
    text: deSettings.marginRules.activeRules.description,
  },
  {
    name: 'operational-agent-supervision',
    path: '/agent/supervision',
    ready: (page: Page) => expect(page.getByTestId('agent-supervision-page')).toBeVisible(),
    mock: mockAgent,
    rows: (page: Page) => page.locator('[data-testid^="proposal-card-prop-"]'),
    label: DE_AGENT.banner.infoAria,
    text: DE_AGENT.banner.description,
  },
]

for (const { width, height } of [{ width: 375, height: 812 }]) {
  test.describe(`InfoHint at ${width}px (AUT-854)`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 640 })

    for (const entry of pages) {
      test(`${entry.name}: ${width < 640 ? 'tap opens popover with 44px target' : 'hover shows tooltip'}`, async ({ page }, testInfo) => {
        await entry.mock(page)
        await new AutoCorePage(page, '').navigate(entry.path)
        await entry.ready(page)

        const trigger = page.getByRole('button', { name: entry.label })
        await expect(trigger).toHaveCount(1)
        // The lists render rows, so a per-row hint would show up as extra triggers.
        await expect(entry.rows(page)).toHaveCount(3)
        // Never nested in a heading.
        await expect(page.locator('h1, h2, h3, h4, h5, h6').locator(`button[aria-label="${entry.label}"]`)).toHaveCount(0)

        if (width < 640) {
          const box = (await trigger.boundingBox())!
          expect(box.width).toBeGreaterThanOrEqual(44)
          expect(box.height).toBeGreaterThanOrEqual(44)
          await trigger.tap()
          await expect(page.getByRole('dialog').getByText(entry.text)).toBeVisible()
        } else {
          await trigger.hover()
          await expect(page.getByRole('tooltip').getByText(entry.text).first()).toBeVisible()
        }
        await testInfo.attach(`info-hint-${entry.name}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })
}

test.describe('InfoHint touch tablet at 768px (AUT-2288)', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  for (const entry of pages) {
    test(`${entry.name}: tablet touch target is at least 44px and tap opens the popover`, async ({ page }, testInfo) => {
      await entry.mock(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
      const problems = watchForErrors(page)
      await new AutoCorePage(page, '').navigate(entry.path)
      await entry.ready(page)

      const trigger = page.getByRole('button', { name: entry.label })
      await expect(trigger).toHaveCount(1)
      const box = (await trigger.boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
      await trigger.tap()
      await expect(page.getByRole('dialog').getByText(entry.text)).toBeVisible()
      expect(problems).toEqual([])
      await testInfo.attach(`info-hint-${entry.name}-tablet-touch-768`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

test.describe('InfoHint mouse desktop at 1280px (AUT-2288)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('settings-margin-rules: mouse keeps the compact 20px target', async ({ page }, testInfo) => {
    const entry = pages[0]
    await entry.mock(page)
    await new AutoCorePage(page, '').navigate(entry.path)
    await entry.ready(page)

    const trigger = page.getByRole('button', { name: entry.label })
    await expect(trigger).toHaveCount(1)
    const box = (await trigger.boundingBox())!
    expect(box.width).toBe(20)
    expect(box.height).toBe(20)
    await testInfo.attach('info-hint-settings-margin-rules-mouse-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('InfoHint keyboard at 1280px (AUT-854)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  for (const key of ['Enter', 'Space']) {
    test(`settings-margin-rules: ${key} opens the popover, Escape closes it and returns focus`, async ({ page }, testInfo) => {
      const entry = pages[0]
      await entry.mock(page)
      await new AutoCorePage(page, '').navigate(entry.path)
      await entry.ready(page)

      const trigger = page.getByRole('button', { name: entry.label })
      await trigger.focus()
      await expect(trigger).toBeFocused()
      await page.keyboard.press(key)
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(entry.text)).toBeVisible()
      await testInfo.attach(`info-hint-keyboard-${key.toLowerCase()}-open-1280`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(trigger).toBeFocused()
    })
  }
})
