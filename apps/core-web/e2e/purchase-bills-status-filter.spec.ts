import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { trackErrors } from './utils/track-errors'

/** AUT-1529: status chips and vendor filter on the incoming bill list; both live in the URL, list and count share them. */
const BOSCH = createMockVendor({ id: 'v-bosch', name: 'Bosch Teile' })
const VW = createMockVendor({ id: 'v-vw', name: 'Volkswagen AG' })
const ROWS = [
  createMockPurchaseBill({ id: 'pi-d1', status: 'DRAFT', vendor_invoice_number: 'ER-D1', vendor: BOSCH, vendor_id: BOSCH.id }),
  createMockPurchaseBill({ id: 'pi-p1', status: 'POSTED', vendor_invoice_number: 'ER-P1', vendor: BOSCH, vendor_id: BOSCH.id }),
  createMockPurchaseBill({ id: 'pi-p2', status: 'POSTED', vendor_invoice_number: 'ER-P2', vendor: VW, vendor_id: VW.id }),
  createMockPurchaseBill({ id: 'pi-x1', status: 'PAID', vendor_invoice_number: 'ER-X1', vendor: VW, vendor_id: VW.id }),
]

const filterRows = (rows: typeof ROWS, params: URLSearchParams) =>
  rows.filter(
    (row) =>
      (!params.get('status') || row.status === params.get('status')) &&
      (!params.get('vendorId') || row.vendor_id === params.get('vendorId')),
  )

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function openList(page: Page, width: number, url: string, rows = ROWS) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({ json: { data: [BOSCH, VW], meta: { total: 2, page: 1, pageSize: 25, pageCount: 1 } } }),
  )
  await mockPurchaseInvoiceSummary(page)
  const requests = await mockCursorList(page, { path: '/api/purchase-invoices', rows, filterRows })
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, 'Eingangsrechnungen').navigate(url)
  return requests
}

for (const width of [1280, 375]) {
  test(`AUT-1529 filter_status=POSTED in the URL shows only open bills in list and count (${width}px)`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests = await openList(page, width, '/purchase-bills?filter_status=POSTED')

    await expect(rowLocator(page, width)).toHaveCount(2)
    await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer')
    await expect(page.getByTestId('status-quick-filter-POSTED')).toHaveAttribute('aria-pressed', 'true')
    expect(requests.list.every((url) => url.searchParams.get('status') === 'POSTED')).toBe(true)
    expect(requests.count.every((url) => url.searchParams.get('status') === 'POSTED')).toBe(true)
    await expectNoPageScroll(page)
    const chip = await page.getByTestId('status-quick-filter-POSTED').boundingBox()
    if (width < 768) expect(chip?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(errors).toEqual([])
    await testInfo.attach(`purchase-bills-status-posted-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1529 chip click sets the URL status, survives reload and a second click clears it', async ({ page }, testInfo) => {
  await openList(page, 1280, '/purchase-bills')
  await expect(rowLocator(page, 1280)).toHaveCount(4)

  await page.getByTestId('status-quick-filter-DRAFT').click()
  await expect(page).toHaveURL(/filter_status=DRAFT/)
  await expect(rowLocator(page, 1280)).toHaveCount(1)
  await testInfo.attach('purchase-bills-status-draft-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await page.reload()
  await expect(page.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'true')
  await expect(rowLocator(page, 1280)).toHaveCount(1)

  await page.getByTestId('status-quick-filter-DRAFT').click()
  await expect(page).not.toHaveURL(/filter_status/)
  await expect(rowLocator(page, 1280)).toHaveCount(4)

  await page.goBack()
  await expect(page).toHaveURL(/filter_status=DRAFT/)
  await expect(page.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'true')
  await expect(rowLocator(page, 1280)).toHaveCount(1)
})

test('AUT-1529 vendor filter narrows list and count, lives in the URL and resets', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const requests = await openList(page, 1280, '/purchase-bills')
  await expect(rowLocator(page, 1280)).toHaveCount(4)

  await page.getByRole('combobox', { name: /Lieferanten/ }).click()
  await page.getByRole('option', { name: 'Volkswagen AG' }).click()
  await expect(page).toHaveURL(/filter_vendorId=v-vw/)
  await expect(rowLocator(page, 1280)).toHaveCount(2)
  await expect(page.getByTestId('data-table-count')).toHaveText('2 Treffer')
  expect(requests.count.at(-1)?.searchParams.get('vendorId')).toBe('v-vw')
  await testInfo.attach('purchase-bills-vendor-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByTestId('status-quick-filter-PAID').click()
  await expect(page).toHaveURL(/filter_status=PAID/)
  await expect(rowLocator(page, 1280)).toHaveCount(1)

  await page.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Alle Lieferanten' }).click()
  await expect(page).not.toHaveURL(/filter_vendorId/)
  await expect(rowLocator(page, 1280)).toHaveCount(1)

  await page.goBack()
  await expect(page).toHaveURL(/filter_status=PAID/)
  await expect(page).toHaveURL(/filter_vendorId=v-vw/)
  await expect(page.getByTestId('status-quick-filter-PAID')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('combobox')).toHaveText('Volkswagen AG')
  await expect(rowLocator(page, 1280)).toHaveCount(1)
  expect(errors).toEqual([])
})

test('AUT-1529 a status without bills shows the empty state', async ({ page }, testInfo) => {
  await openList(page, 375, '/purchase-bills?filter_status=DRAFT', ROWS.filter((row) => row.status !== 'DRAFT'))

  await expect(rowLocator(page, 375)).toHaveCount(0)
  await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer')
  await expect(page.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'true')
  await testInfo.attach('purchase-bills-status-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
