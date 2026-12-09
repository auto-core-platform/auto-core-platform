import { test, expect, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1566: status chips on the purchase order list; the status lives in the URL, list and counts share it. */
const ROWS = [
  createMockPurchaseOrder({ id: 'po-d1', order_number: 'PO-D1', status: 'DRAFT' }),
  createMockPurchaseOrder({ id: 'po-s1', order_number: 'PO-S1', status: 'SENT' }),
  createMockPurchaseOrder({ id: 'po-s2', order_number: 'PO-S2', status: 'SENT' }),
  createMockPurchaseOrder({ id: 'po-p1', order_number: 'PO-P1', status: 'PARTIAL' }),
  createMockPurchaseOrder({ id: 'po-c1', order_number: 'PO-C1', status: 'COMPLETED' }),
  createMockPurchaseOrder({ id: 'po-c2', order_number: 'PO-C2', status: 'COMPLETED' }),
  createMockPurchaseOrder({ id: 'po-c3', order_number: 'PO-C3', status: 'COMPLETED' }),
]

const byStatus = (rows: typeof ROWS, params: URLSearchParams) => {
  const status = params.get('status')
  if (status === 'in_transit') return rows.filter((row) => row.status === 'SENT' || row.status === 'PARTIAL')
  return status ? rows.filter((row) => row.status === status) : rows
}

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockOrders(page: Page, options: { rows?: typeof ROWS; failCount?: boolean } = {}) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  return mockCursorList(page, { path: '/api/purchase-orders', rows: options.rows ?? ROWS, filterRows: byStatus, failCount: options.failCount })
}

const openList = (page: Page, query = '') => new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders${query}`)

for (const width of [1280, 375]) {
  test(`AUT-1566 without a status the list shows sent and partial orders with counts (${width}px)`, async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const requests = await mockOrders(page)
    await page.setViewportSize({ width, height: 812 })
    await openList(page)

    await expect(rowLocator(page, width)).toHaveCount(3)
    await expect(page.getByTestId('status-quick-filter-OPEN')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('status-quick-filter-OPEN')).toContainText('(3)')
    await expect(page.getByTestId('status-quick-filter-DRAFT')).toContainText('(1)')
    await expect(page.getByTestId('status-quick-filter-COMPLETED')).toContainText('(3)')
    await expect(page.getByTestId('status-quick-filter-ALL')).toContainText('(7)')
    expect(requests.list.every((url) => url.searchParams.get('status') === 'in_transit')).toBe(true)
    await expectNoPageScroll(page)
    if (width < 768) {
      const chip = await page.getByTestId('status-quick-filter-OPEN').boundingBox()
      expect(chip?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    expect(problems).toEqual([])
    await testInfo.attach(`purchase-orders-status-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1566 a chip click sets the URL status and it survives a reload', async ({ page }, testInfo) => {
  await mockOrders(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await openList(page)

  await page.getByTestId('status-quick-filter-COMPLETED').click()
  await expect(page).toHaveURL(/filter_status=COMPLETED/)
  await expect(rowLocator(page, 1280)).toHaveCount(3)

  await page.reload()
  await expect(page.getByTestId('status-quick-filter-COMPLETED')).toHaveAttribute('aria-pressed', 'true')
  await expect(rowLocator(page, 1280)).toHaveCount(3)
  await testInfo.attach('purchase-orders-status-completed-reloaded-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByTestId('status-quick-filter-ALL').click()
  await expect(page).toHaveURL(/filter_status=ALL/)
  await expect(rowLocator(page, 1280)).toHaveCount(7)
  await testInfo.attach('purchase-orders-status-all-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1566 a status without orders shows the empty state', async ({ page }, testInfo) => {
  await mockOrders(page, { rows: ROWS.filter((row) => row.status !== 'DRAFT') })
  await page.setViewportSize({ width: 375, height: 812 })
  await openList(page, '?filter_status=DRAFT')

  await expect(rowLocator(page, 375)).toHaveCount(0)
  await expect(page.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'true')
  await testInfo.attach('purchase-orders-status-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1566 failing counts hide the numbers and keep the list usable', async ({ page }, testInfo) => {
  await mockOrders(page, { failCount: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await openList(page)

  await expect(rowLocator(page, 1280)).toHaveCount(3)
  await expect(page.getByTestId('status-quick-filter-OPEN')).not.toContainText('(')
  await testInfo.attach('purchase-orders-status-count-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
