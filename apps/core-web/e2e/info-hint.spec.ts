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
  await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
    route.fulfill(json(route.request().url().includes('threshold') ? { thresholdPercent: 10 } : [])),
  )
}

async function mockAgent(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) => route.fulfill(json({ data: [], next_cursor: null })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-actions'), (route) => route.fulfill(json({ data: [] })))
}

const pages = [
  {
    name: 'settings-margin-rules',
    path: '/settings/margin-rules',
    ready: (page: Page) => expect(page.getByRole('heading', { level: 1, name: deSettings.tabs.marginRules })).toBeVisible(),
    mock: mockSettings,
    label: deSettings.marginRules.activeRules.infoAria,
    text: deSettings.marginRules.activeRules.description,
  },
  {
    name: 'operational-agent-supervision',
    path: '/agent/supervision',
    ready: (page: Page) => expect(page.getByTestId('agent-supervision-page')).toBeVisible(),
    mock: mockAgent,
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
