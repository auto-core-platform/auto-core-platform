import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { GROSS_PROFIT_DOCUMENTS, GROSS_PROFIT_REPORT } from './utils/gross-profit-mock'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

const t = deFinance.grossProfit

test.describe('Gross profit page (AUT-4519)', () => {
  test('shows the rows of a month and the documents behind one on a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/gross-profit'), (route) => {
      const row = new URL(route.request().url()).searchParams.get('row')
      return route.fulfill({
        json: row ? { ...GROSS_PROFIT_REPORT, documents: GROSS_PROFIT_DOCUMENTS } : GROSS_PROFIT_REPORT,
      })
    })
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
    }

    await page.goto('/finance/gross-profit')
    await page.getByRole('button', { name: new RegExp(t.rows.parts_counter) }).click()

    await expect(page.getByRole('link', { name: 'RE-2026-0101' })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await testInfo.attach('gross-profit-page-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
