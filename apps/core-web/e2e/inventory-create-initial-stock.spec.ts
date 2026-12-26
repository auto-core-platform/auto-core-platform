import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockInventoryItem, createMockStorageLocation } from './utils/mock-factories'

/**
 * AUT-1464: "+ Artikel" books the opening stock in the same step and the created toast opens the new item.
 * Demo data only; every API response is mocked.
 */
const copy = deInventory.addItemDialog
const receive = deInventory.dialogs.receiveStock
const BIN = createMockStorageLocation({ id: 'loc-bin-1', code: 'A-01', name: 'Regal A, Fach 01', type: 'bin' })

type CreateRequest = { sku: string; initial_stock?: { locationId: string; quantity: number } }

const BIN_LABEL = `${BIN.code} — ${BIN.name}`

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

async function pickBin(page: Page, dialog: ReturnType<Page['getByRole']>) {
  await dialog.getByRole('combobox', { name: receive.storageBin }).click()
  await page.getByRole('option', { name: BIN_LABEL }).click()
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

async function fillItem(page: Page) {
  await page.getByRole('button', { name: copy.trigger }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(copy.sku).fill('UIA-INV-0001')
  await dialog.getByLabel(copy.name).fill('Bremsscheibe vorne')
  await dialog.getByLabel(copy.costPrice).fill('42')
  await dialog.getByLabel(copy.retailPrice).fill('89')
  return dialog
}

test.describe('Inventory create with opening stock (AUT-1464)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN an admin enters bin and quantity THEN one create request books the stock and the toast opens the item (de, 375)', { tag: ['@golden-stock'] }, async ({
    page,
  }, testInfo) => {
    const requests: CreateRequest[] = []
    const problems = collectProblems(page)
    // The mocked list is read per request, so the refresh after the create returns the new row too.
    const rows = [createMockInventoryItem({ sku: 'MOCK-SKU-001' })]
    await mockInventoryPage(
      page,
      (body) => {
        requests.push(body)
        rows.push(createMockInventoryItem({ id: 'new-item-1', sku: body.sku, name: 'Bremsscheibe vorne' }))
        return { status: 201, json: { id: 'new-item-1' } }
      },
      rows,
    )
    // The created item is loaded once so it stays visible wherever the sort puts it (AUT-2289).
    await page.route(/\/api\/inventory\/new-item-1$/, (route) =>
      route.fulfill({ json: { ...createMockInventoryItem({ id: 'new-item-1', sku: 'UIA-INV-0001', name: 'Bremsscheibe vorne' }), cost_price: 42 } }),
    )
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    await expect(dialog.getByText(copy.initialStock.heading)).toBeVisible()
    await pickBin(page, dialog)
    await dialog.getByLabel(receive.quantity).fill('2')
    await expect(dialog.getByLabel(receive.quantity)).toHaveValue('2')
    await testInfo.attach('aut-1464-initial-stock-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: copy.submit }).click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]?.initial_stock).toEqual({ locationId: BIN.id, quantity: 2 })

    const openAction = page.getByRole('button', { name: copy.open })
    await expect(openAction).toBeVisible()
    await expect(page.getByText(copy.created)).toBeVisible()
    await expect(page.getByText('Bremsscheibe vorne')).toBeVisible()
    // Let the toast finish its enter animation before the picture is taken.
    await expect
      .poll(() => page.locator('[data-sonner-toast]').first().evaluate((el) => Number(getComputedStyle(el).opacity)))
      .toBe(1)
    const box = await openAction.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-1464-created-toast-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    expect(problems).toEqual([])
    await openAction.click()
    await expect(page).toHaveURL(/\/inventory\/new-item-1\/ledger\?sku=UIA-INV-0001/)
  })

  test('WHEN a quantity is entered without a bin THEN the dialog refuses and sends nothing (de, 375)', async ({
    page,
  }, testInfo) => {
    const requests: CreateRequest[] = []
    await mockInventoryPage(page, (body) => {
      requests.push(body)
      return { status: 201, json: { id: 'x' } }
    })
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    await dialog.getByLabel(receive.quantity).fill('2')
    await dialog.getByRole('button', { name: copy.submit }).click()

    const alert = dialog.getByRole('alert')
    await expect(alert).toHaveText(copy.errors.required)
    await expect(dialog.getByRole('combobox', { name: receive.storageBin })).toBeVisible()
    await alert.scrollIntoViewIfNeeded()
    expect(requests).toHaveLength(0)
    await testInfo.attach('aut-1464-initial-stock-incomplete-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the server refuses the create THEN the list shows the failure and no open action (de, 375)', async ({
    page,
  }, testInfo) => {
    await mockInventoryPage(page, () => ({ status: 403, json: { message: 'Forbidden' } }))
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    await pickBin(page, dialog)
    await dialog.getByLabel(receive.quantity).fill('2')
    await dialog.getByRole('button', { name: copy.submit }).click()

    await expect(page.getByRole('button', { name: copy.open })).toHaveCount(0)
    await expect(page.getByText('Bremsscheibe vorne')).toBeVisible()
    await testInfo.attach('aut-1464-create-refused-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a sales member opens the dialog THEN the opening stock section is not offered (de, 375)', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    await mockInventoryPage(page, () => ({ status: 201, json: { id: 'x' } }))
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    await expect(dialog.getByLabel(copy.retailPrice)).toBeVisible()
    await expect(dialog.getByText(copy.initialStock.heading)).toHaveCount(0)
    await testInfo.attach('aut-1464-initial-stock-hidden-sales-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the new part number is not in the reloaded list THEN the real row stays on top, clickable, and opens (AUT-2289, de, 375)', async ({
    page,
  }, testInfo) => {
    const problems = collectProblems(page)
    await mockInventoryPage(page, () => ({ status: 201, json: { id: 'new-item-9' } }))
    await page.route(/\/api\/inventory\/new-item-9$/, (route) =>
      route.fulfill({ json: { ...createMockInventoryItem({ id: 'new-item-9', sku: 'ZZZ-TEST-01', name: 'Zeitfenster-Test' }), cost_price: 42 } }),
    )
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    await dialog.getByLabel(copy.sku).fill('ZZZ-TEST-01')
    await dialog.getByLabel(copy.name).fill('Zeitfenster-Test')
    await dialog.getByRole('button', { name: copy.submit }).click()

    const row = page.locator('[data-table-row="true"]', { hasText: 'ZZZ-TEST-01' })
    await expect(row).toBeVisible({ timeout: 2000 })
    await expect(row).not.toHaveAttribute('aria-disabled', 'true')
    await expect(page.locator('[data-table-row="true"]').first()).toContainText('ZZZ-TEST-01')
    await expect(page.getByRole('button', { name: copy.open })).toBeVisible()
    // Stays beyond the old five-second bound of the placeholder.
    await page.waitForTimeout(5500)
    await expect(row).toBeVisible()
    await testInfo.attach('aut-2289-created-row-pinned-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await row.click()
    await expect(page).toHaveURL(/\/inventory\/new-item-9\/ledger\?sku=ZZZ-TEST-01/)
    expect(problems).toEqual([])
  })

  test('WHEN the part number only differs in separators THEN the dialog links the existing part and creates after the confirmation (AUT-3130, de, 375)', async ({
    page,
  }, testInfo) => {
    const requests: (CreateRequest & { confirm_similar_sku?: boolean })[] = []
    const problems = collectProblems(page)
    await mockInventoryPage(page, (body) => {
      requests.push(body)
      return { status: 201, json: { id: 'new-item-3' } }
    })
    // Registered after the page mocks, so it wins over their empty lookup answer.
    await page.route(/\/api\/inventory\/sku-lookup\//, (route) =>
      route.fulfill({
        json: {
          exists: false,
          itemId: null,
          similar: [{ itemId: 'item-oil', sku: 'AU-OEL-5W30', brandId: null, unit: 'l', quantityAvailable: 20.8 }],
        },
      }),
    )
    await page.route(/\/api\/inventory\/new-item-3$/, (route) =>
      route.fulfill({ json: { ...createMockInventoryItem({ id: 'new-item-3', sku: 'AUOEL5W30' }), cost_price: 42 } }),
    )
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    await dialog.getByLabel(copy.sku).fill('AUOEL5W30')
    await dialog.getByLabel(copy.name).focus()
    await expect(dialog.getByRole('alert')).toContainText('AU-OEL-5W30 · 20,8 l')
    await expect(dialog.getByRole('link', { name: copy.skuExistsOpen })).toBeVisible()
    await dialog.getByRole('button', { name: copy.submit }).click()
    await expect(dialog.getByText(copy.skuSimilarConfirmMissing)).toBeVisible()
    expect(requests).toHaveLength(0)
    await dialog.getByText(copy.skuSimilarConfirmMissing).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-3130-similar-part-number-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('checkbox', { name: copy.skuSimilarConfirm }).click()
    await dialog.getByRole('button', { name: copy.submit }).click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]?.confirm_similar_sku).toBe(true)
    expect(problems).toEqual([])
  })
})
