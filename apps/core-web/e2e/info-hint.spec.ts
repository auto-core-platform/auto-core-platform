import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const list = { data: [], meta: { total: 0, page: 1, limit: 20, pageCount: 1 } }

async function mockSettings(page: Page) {
  for (const path of ['/api/finance/revenue-groups', '/api/me/sites', '/api/sites', '/api/workshop/resources']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(json({ lock_date: null, invoice_prefix: 'RE-', next_invoice_number: 1000 })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill(json(list)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) => route.fulfill(json(list)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) => route.fulfill(json({ timezone: 'Europe/Vienna' })))
  const rules = [1, 2, 3].map((priority) => ({
    id: `rule-${priority}`,
    name: `Regel ${priority}`,
    priority,
    brand_id: null,
    revenue_group_id: null,
    brand: null,
    revenue_group: null,
    cost_min: null,
    cost_max: null,
    markup_percent: '15',
    use_supplier_rrp: false,
    rounding: 'NONE',
    is_active: true,
  }))
  await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
    route.fulfill(json(route.request().url().includes('threshold') ? { thresholdPercent: 10 } : rules)),
  )
}

const proposals = [1, 2, 3].map((n) => ({
  id: `prop-${n}`,
  tenant_id: 'test-tenant',
  trace_id: `${n}${n}${n}${n}${n}${n}${n}${n}-1111-1111-1111-111111111111`,
  action_type: 'sales_order.apply_discount',
  tier: 'PROPOSE',
  status: 'PENDING',
  payload_json: { agent_id: 'sales-agent', entity_type: 'SalesOrder', entity_id: `so-${n}`, amount_cents: 15000 },
  preview_json: { diff: '- 150.00 EUR discount' },
  decided_by: null,
  decided_at: null,
  reason: null,
  expires_at: '2030-10-11T12:00:00.000Z',
  created_at: '2030-10-04T12:00:00.000Z',
  updated_at: '2030-10-04T12:00:00.000Z',
}))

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
    rows: (page: Page) => page.getByRole('row', { name: /^.*Regel \d/ }),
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

for (const { width, height } of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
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
