import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockInventoryItem, createMockRevenueGroup } from './utils/mock-factories'

/** AUT-2170: "+ Artikel" offers the revenue group, preselected with the default group. Demo data only; every API response is mocked. */
const copy = deInventory.addItemDialog
const GROUPS = [
  createMockRevenueGroup({ id: 1, name: 'Teile', tax_rate: 20, is_default: true }),
  createMockRevenueGroup({ id: 2, name: 'Reifen', tax_rate: 20, is_default: false }),
]

type CreateRequest = { sku: string; revenue_group_id?: number }

async function mockPage(page: Page, onCreate: (body: CreateRequest) => void, groupsStatus = 200) {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } } }),
  )
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/inventory/locations']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
    route.fulfill({ json: { data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } } }),
  )
  await page.route(/\/api\/inventory\/sku-lookup\//, (route) => route.fulfill({ json: { exists: false, itemId: null } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) =>
    groupsStatus === 200
      ? route.fulfill({ json: GROUPS })
      : route.fulfill({ status: groupsStatus, json: { statusCode: groupsStatus, message: 'boom' } }),
  )
  await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem({ sku: 'MOCK-SKU-001' })] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    onCreate(route.request().postDataJSON() as CreateRequest)
    return route.fulfill({ status: 201, json: { id: 'new-item-1' } })
  })
}

async function fillItem(page: Page) {
  await page.getByRole('button', { name: copy.trigger }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(copy.sku).fill('UIA-RG-0001')
  await dialog.getByLabel(copy.name).fill('Winterreifen 205/55')
  await dialog.getByLabel(copy.costPrice).fill('60')
  await dialog.getByLabel(copy.retailPrice).fill('99')
  return dialog
}

test.describe('Inventory create with revenue group (AUT-2170)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a new item is created THEN the default group is preselected and a picked group is sent (de, 375)', async ({ page }, testInfo) => {
    const requests: CreateRequest[] = []
    await mockPage(page, (body) => requests.push(body))
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    const select = dialog.getByRole('combobox', { name: deInventory.revenueGroup.label })
    await expect(select).toContainText('Teile (20 %)')
    await testInfo.attach('aut-2170-revenue-group-default-preselected-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await select.click()
    await page.getByRole('option', { name: 'Reifen (20 %)' }).click()
    await expect(select).toContainText('Reifen (20 %)')
    await testInfo.attach('aut-2170-revenue-group-picked-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: copy.submit }).click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]?.revenue_group_id).toBe(2)
  })

  test('WHEN the revenue groups cannot be loaded THEN the dialog says so and the item is created without a group (de, 375)', async ({ page }, testInfo) => {
    const requests: CreateRequest[] = []
    await mockPage(page, (body) => requests.push(body), 500)
    await page.goto('/inventory')
    await page.locator('[data-table-row="true"]').first().waitFor()

    const dialog = await fillItem(page)
    await expect(dialog.getByText(deInventory.revenueGroup.loadFailed)).toBeVisible()
    await testInfo.attach('aut-2170-revenue-groups-load-failed-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: copy.submit }).click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]).not.toHaveProperty('revenue_group_id')
  })
})
