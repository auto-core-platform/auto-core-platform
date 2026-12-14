import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockInventoryItem, createMockStorageLocation } from './utils/mock-factories'

/**
 * AUT-2289: a created item whose part number sorts outside the loaded list stays visible and clickable.
 * Demo data only; every API response is mocked.
 */
const copy = deInventory.addItemDialog
const BIN = createMockStorageLocation({ id: 'loc-bin-1', code: 'A-01', name: 'Regal A, Fach 01', type: 'bin' })

type CreateRequest = { sku: string }

/** Console, page and network problems of the flow; the test asserts the list stays empty. */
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

async function mockInventoryPage(
  page: Page,
  onCreate: (body: CreateRequest) => { status: number; json: unknown },
  listRows: ReturnType<typeof createMockInventoryItem>[] = [createMockInventoryItem({ sku: 'MOCK-SKU-001' })],
) {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } } }),
  )
  await page.route(/\/api\/margin-rules\/retail-suggestion/, (route) =>
    route.fulfill({ json: { retail_price: null, rule_name: null } }),
  )
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
    route.fulfill({ json: { data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } } }),
  )
  await page.route(/\/api\/inventory\/sku-lookup\//, (route) => route.fulfill({ json: { exists: false, itemId: null } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [BIN] }))
  await mockCursorList(page, { path: '/api/inventory', rows: listRows })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const answer = onCreate(route.request().postDataJSON() as CreateRequest)
    return route.fulfill({ status: answer.status, json: answer.json })
  })
}


test.describe('Created item outside the loaded list (AUT-2289)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the new part number is not in the reloaded list THEN the real row stays on top and opens the item (de, 375)', async ({
    page,
  }, testInfo) => {
    const problems = collectProblems(page)
    await mockInventoryPage(page, () => ({ status: 201, json: { id: 'new-item-9' } }))
    await page.route(/\/api\/inventory\/new-item-9$/, (route) =>
      route.fulfill({ json: { ...createMockInventoryItem({ id: 'new-item-9', sku: 'ZZZ-TEST-01', name: 'Zeitfenster-Test' }), cost_price: 42 } }),
    )
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    await page.getByRole('button', { name: copy.trigger }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(copy.sku).fill('ZZZ-TEST-01')
    await dialog.getByLabel(copy.name).fill('Zeitfenster-Test')
    await dialog.getByLabel(copy.costPrice).fill('42')
    await dialog.getByLabel(copy.retailPrice).fill('89')
    await dialog.getByRole('button', { name: copy.submit }).click()

    const row = page.locator('[data-table-row="true"]', { hasText: 'ZZZ-TEST-01' })
    await expect(row).toBeVisible({ timeout: 2000 })
    await expect(page.getByRole('button', { name: copy.open })).toBeVisible()
    // Stays beyond the old five-second bound of the placeholder.
    await page.waitForTimeout(5500)
    await expect(row).toBeVisible()
    await testInfo.attach('aut-2289-created-row-pinned-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
})
