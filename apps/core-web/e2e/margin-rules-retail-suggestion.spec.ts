import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { mockCursorList } from './utils/cursor-list-mock'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import { createMockInventoryItem, createMockStorageLocation } from './utils/mock-factories'
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'

/**
 * AUT-2179: margin rules suggest the retail price when an item is created, and the settings page names where rules apply.
 * Demo data only; every API response is mocked.
 */
const copy = deInventory.addItemDialog
const BIN = createMockStorageLocation({
  id: 'loc-bin-1',
  code: 'A-01',
  name: 'Regal A, Fach 01',
  type: 'bin',
})
type Suggestion = { retail_price: number | null; rule_name: string | null }

function collectProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockInventoryPage(page: Page, suggestion: Suggestion) {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({
      json: {
        data: [],
        meta: { total: 0, page: 1, limit: 100, totalPages: 0 },
      },
    }),
  )
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
    route.fulfill({
      json: {
        data: [],
        meta: { limit: 50, hasNextPage: false, nextCursor: null },
      },
    }),
  )
  await page.route(/\/api\/inventory\/sku-lookup\//, (route) =>
    route.fulfill({ json: { exists: false, itemId: null } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [BIN] }))
  await mockCursorList(page, {
    path: '/api/inventory',
    rows: [createMockInventoryItem({ sku: 'MOCK-SKU-001' })],
  })
  await page.route(/\/api\/margin-rules\/retail-suggestion/, (route) => route.fulfill({ json: suggestion }))
}

const ITEM_ID = 'ca741728-ea90-55d8-a2e3-91ee29520c58'

/** Ledger page of one item (cost 6, retail 10) with the suggestion endpoint answering the given rule price. */
async function openItemLedger(page: Page, suggestion: Suggestion, threshold = 20) {
  const item = createMockInventoryItem({
    id: ITEM_ID,
    sku: 'OF-1007-MAH',
    name: 'Ölfilter',
    price: 10,
    quantity_available: 5,
  })
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await mockInventoryPageChrome(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) => route.fulfill({ json: [] }))
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) =>
    route.fulfill({ json: { ...item, cost_price: 6, brand_id: null } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) =>
    route.fulfill({ json: inventoryHistoryPage([]) }),
  )
  for (const path of ['stock-by-location', 'stock-other-sites']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/${path}`), (route) =>
      route.fulfill({ json: [] }),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [BIN] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjustment-valuation`), (route) =>
    route.fulfill({ json: { unitCost: null, valueSource: null, canOverrideValue: false } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: { data: [item], meta: { total: 1, page: 1, limit: 50, totalPages: 1 } } }),
  )
  await page.route(/\/api\/margin-rules\/retail-suggestion/, (route) => route.fulfill({ json: suggestion }))
  await page.route(/\/api\/margin-rules\/threshold/, (route) =>
    route.fulfill({ json: { price_jump_threshold_percent: threshold, threshold_percent: threshold } }),
  )
  await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
  await page.waitForLoadState('networkidle')
}

for (const { width, height } of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Margin rule retail suggestion (AUT-2179) at ${width}px`, () => {
    test.use({ viewport: { width, height } })

    test('WHEN a cost is entered for a new item THEN the rule retail price is offered and applied with one click', async ({
      page,
    }, testInfo) => {
      const problems = collectProblems(page)
      await mockInventoryPage(page, {
        retail_price: 13.9,
        rule_name: 'Kleinteile',
      })
      await page.goto('/inventory')
      await page.locator('[data-table-row="true"]').first().waitFor()
      await page.getByRole('button', { name: copy.trigger }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(copy.costPrice).fill('8.4')
      const hint = dialog.getByTestId('retail-suggestion')
      await expect(hint).toContainText('Kleinteile')
      const apply = hint.getByRole('button', {
        name: deInventory.retailSuggestion.apply,
      })
      expect((await apply.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      // The sticky footer covers the hint at 375px otherwise.
      await apply.scrollIntoViewIfNeeded()
      await expect(apply).toBeInViewport()
      await testInfo.attach(`retail-suggestion-offered-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await apply.click()
      await expect(dialog.getByLabel(copy.retailPrice)).toHaveValue('13.9')
      await expect(hint).toBeHidden()
      await testInfo.attach(`retail-suggestion-applied-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })

    test('WHEN no rule matches THEN no suggestion is shown', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockInventoryPage(page, { retail_price: null, rule_name: null })
      await page.goto('/inventory')
      await page.locator('[data-table-row="true"]').first().waitFor()
      await page.getByRole('button', { name: copy.trigger }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(copy.costPrice).fill('8.4')
      await expect(dialog.getByLabel(copy.costPrice)).toHaveValue('8.4')
      await expect(dialog.getByTestId('retail-suggestion')).toHaveCount(0)
      await dialog.getByLabel(copy.retailPrice).scrollIntoViewIfNeeded()
      await testInfo.attach(`retail-suggestion-none-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })

    test('WHEN the cost of an existing item changes THEN the edit dialog offers the rule retail price', async ({
      page,
    }, testInfo) => {
      const problems = collectProblems(page)
      await openItemLedger(page, { retail_price: 13.9, rule_name: 'Kleinteile' })
      await page.getByRole('button', { name: deInventory.actions.edit }).first().click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('retail-suggestion')).toHaveCount(0)
      await dialog.getByLabel(deInventory.dialogs.editItem.costPrice).fill('8.4')
      const hint = dialog.getByTestId('retail-suggestion')
      await expect(hint).toContainText('Kleinteile')
      await hint.scrollIntoViewIfNeeded()
      await testInfo.attach(`retail-suggestion-edit-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await hint.getByRole('button', { name: deInventory.retailSuggestion.apply }).click()
      await expect(dialog.getByLabel(deInventory.dialogs.editItem.retailPrice)).toHaveValue('13.9')
      expect(problems).toEqual([])
    })

    test('AUT-1465 WHEN retail is below cost in the create dialog THEN markup, margin and a warning show and saving stays possible', async ({
      page,
    }, testInfo) => {
      const problems = collectProblems(page)
      await mockInventoryPage(page, { retail_price: null, rule_name: null })
      const created: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        created.push(route.request().postDataJSON())
        return route.fulfill({
          status: 201,
          json: createMockInventoryItem({ id: 'new-1', sku: 'UIA-1465', name: 'Testteil' }),
        })
      })
      // The app reads the created item back; an unmocked read answers 502 in this harness.
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/new-1'), (route) =>
        route.fulfill({ status: 200, json: createMockInventoryItem({ id: 'new-1', sku: 'UIA-1465', name: 'Testteil' }) }),
      )
      await page.goto('/inventory')
      await page.locator('[data-table-row="true"]').first().waitFor()
      await page.getByRole('button', { name: copy.trigger }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(copy.sku).fill('UIA-1465')
      await dialog.getByLabel(copy.name).fill('Testteil')
      await dialog.getByLabel(copy.costPrice).fill('10')
      await dialog.getByLabel(copy.retailPrice).fill('20')
      const hint = dialog.getByTestId('price-margin-hint')
      await expect(hint).toContainText('Aufschlag 100 %')
      await expect(hint).toContainText('Marge 50 %')
      await expect(hint).not.toContainText(deInventory.priceMargin.belowCost)
      await hint.scrollIntoViewIfNeeded()
      await testInfo.attach(`price-margin-ok-create-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByLabel(copy.retailPrice).fill('5')
      await expect(hint).toContainText(deInventory.priceMargin.belowCost)
      await hint.scrollIntoViewIfNeeded()
      await testInfo.attach(`price-margin-below-cost-create-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByRole('button', { name: copy.submit }).click()
      await expect(dialog).toBeHidden()
      expect(created).toHaveLength(1)
      expect(created[0]).toMatchObject({ cost_price: 10, retail_price: 5 })
      expect(problems).toEqual([])
    })

    test('AUT-1465 WHEN retail is below cost in the edit dialog THEN the warning shows and clears again', async ({
      page,
    }, testInfo) => {
      const problems = collectProblems(page)
      await openItemLedger(page, { retail_price: null, rule_name: null })
      await page.getByRole('button', { name: deInventory.actions.edit }).first().click()
      const dialog = page.getByRole('dialog')
      const hint = dialog.getByTestId('price-margin-hint')
      await dialog.getByLabel(deInventory.dialogs.editItem.costPrice).fill('10')
      await dialog.getByLabel(deInventory.dialogs.editItem.retailPrice).fill('5')
      await expect(hint).toContainText(deInventory.priceMargin.belowCost)
      await expect(hint).toContainText('Aufschlag -50 %')
      await hint.scrollIntoViewIfNeeded()
      await expect(dialog.getByRole('button', { name: deInventory.actions.saveChanges })).toBeEnabled()
      await testInfo.attach(`price-margin-below-cost-edit-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByLabel(deInventory.dialogs.editItem.retailPrice).fill('15')
      await expect(hint).not.toContainText(deInventory.priceMargin.belowCost)
      await expect(hint).toContainText('Aufschlag 50 %')
      expect(problems).toEqual([])
    })

    test('WHEN a receipt has a new unit cost above the price jump threshold THEN the receipt offers the new retail price', async ({
      page,
    }, testInfo) => {
      const problems = collectProblems(page)
      await openItemLedger(page, { retail_price: 13.9, rule_name: 'Kleinteile' })
      await page.getByRole('button', { name: deInventory.actions.receive }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(deInventory.dialogs.receiveStock.unitCost).fill('8,4')
      const hint = dialog.getByTestId('receive-retail-hint')
      await expect(hint).toContainText('13,90')
      expect((await hint.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await hint.scrollIntoViewIfNeeded()
      await testInfo.attach(`retail-suggestion-receipt-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })

    test('WHEN the margin rules settings open THEN they name where rules apply', async ({ page }, testInfo) => {
      await mockCommonSettingsApi(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
      await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
        route.fulfill({
          json: route.request().url().includes('threshold') ? { thresholdPercent: 10 } : [],
        }),
      )
      await new AutoCorePage(page, '').navigate('/settings/margin-rules')
      await page.getByRole('button', { name: deSettings.marginRules.activeRules.infoAria }).click()
      await expect(page.getByTestId('margin-rules-applies-to')).toHaveText(deSettings.marginRules.activeRules.appliesTo)
      await testInfo.attach(`margin-rules-applies-to-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
