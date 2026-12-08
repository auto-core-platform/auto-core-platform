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
const BIN = createMockStorageLocation({ id: 'loc-bin-1', code: 'A-01', name: 'Regal A, Fach 01', type: 'bin' })

type CreateRequest = { sku: string; initial_stock?: { locationId: string; quantity: number } }

async function mockInventoryPage(page: Page, onCreate: (body: CreateRequest) => { status: number; json: unknown }) {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } } }),
  )
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
    route.fulfill({ json: { data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [BIN] }))
  await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem({ sku: 'MOCK-SKU-001' })] })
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

  test('WHEN an admin enters bin and quantity THEN one create request books the stock and the toast opens the item (de, 375)', async ({
    page,
  }, testInfo) => {
    const requests: CreateRequest[] = []
    await mockInventoryPage(page, (body) => {
      requests.push(body)
      return { status: 201, json: { id: 'new-item-1' } }
    })
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    await expect(dialog.getByText(copy.initialStock.heading)).toBeVisible()
    await dialog.getByRole('combobox', { name: copy.initialStock.bin }).click()
    await page.getByRole('option', { name: BIN.name }).click()
    await dialog.getByLabel(copy.initialStock.quantity).fill('2')
    await expect(dialog.getByLabel(copy.initialStock.quantity)).toHaveValue('2')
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
    const box = await openAction.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-1464-created-toast-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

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
    await dialog.getByLabel(copy.initialStock.quantity).fill('2')
    await dialog.getByRole('button', { name: copy.submit }).click()

    await expect(page.getByText(copy.initialStock.incomplete)).toBeVisible()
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
    await dialog.getByRole('combobox', { name: copy.initialStock.bin }).click()
    await page.getByRole('option', { name: BIN.name }).click()
    await dialog.getByLabel(copy.initialStock.quantity).fill('2')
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
})
