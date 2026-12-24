import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { REVENUE_STATEMENT } from './utils/revenue-mock'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

const t = deFinance.revenue

test.describe('Revenue page (AUT-4415)', () => {
  test('shows the totals of a day with the documents behind them on a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-report'), (route) =>
      route.fulfill({ json: REVENUE_STATEMENT }),
    )
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
    }

    await page.goto('/finance/revenue')

    await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible()
    await expect(page.getByRole('list', { name: t.totals })).toContainText('12.168,00')
    await expect(page.getByRole('link', { name: 'RE-2026-0002' })).toBeVisible()
    await testInfo.attach('revenue-page-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
