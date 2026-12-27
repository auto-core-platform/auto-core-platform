import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { expect, test } from './fixtures/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

const t = deInventory.value

function row(itemId: string, sku: string, name: string, quantity: string, price: string | null, value: string | null) {
  return { itemId, sku, name, unit: 'pcs', quantity, averageUnitCost: price, value, stockQuantity: quantity }
}

test.describe('Stock value report (AUT-3146)', () => {
  test('WHEN the report with a later booked count is opened on a phone THEN rows and both sums fit the width', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectFlowErrors(page)
    await ensureDefaultScopeContextHandshake(page)
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory-value'), (route) =>
      route.fulfill({
        json: {
          date: '2025-12-31',
          today: '2026-01-08',
          legalEntityId: '11111111-1111-4111-8111-111111111111',
          siteId: null,
          legalEntities: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Muster Fahrzeughandel GmbH' }],
          sites: [],
          rows: [
            row('a', 'MANN-W71275', 'Ölfilter Mann W 712/75', '1200', '4.2500', '5100.00'),
            row('b', '0986494000BOSCHBREMSBELAGSATZ', 'Bremsbelagsatz Vorderachse', '18', '31.9000', '574.20'),
            row('c', 'ADBLUE-10', 'AdBlue Kanister', '6', null, null),
          ],
          totalValue: '5674.20',
          unvaluedCount: 1,
          lateCountDifferences: { quantity: '-2', value: '-8.50', unvaluedCount: 0 },
          totalValueWithLate: '5665.70',
        },
      }),
    )

    await page.goto('/inventory-value?date=2025-12-31')

    await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible()
    await expect(page.getByTestId('inventory-value-total')).toContainText('5.674,20')
    await expect(page.getByTestId('inventory-value-total-late')).toContainText('5.665,70')
    await expect(page.getByText('MANN-W71275')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    const exportButton = page.getByRole('button', { name: t.export })
    await expect.poll(async () => Math.round((await exportButton.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('inventory-value-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
