import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { trackErrors } from './utils/track-errors'

/** AUT-3254: vendor, total and status sorts of the incoming bill list are answered by the server over all pages. */
const VENDORS = ['Albrecht Teile', 'Zimmer KG', 'Mayr GmbH'].map((name, index) => createMockVendor({ id: `v-${index}`, name }))
const STATUSES = ['DRAFT', 'POSTED', 'PAID'] as const
const ROWS = Array.from({ length: 24 }, (_, index) => {
  const vendor = VENDORS[index % VENDORS.length]
  return createMockPurchaseBill({
    id: `pi-${index}`,
    vendor_invoice_number: `ER-${String(index).padStart(2, '0')}`,
    status: STATUSES[(index * 2) % STATUSES.length],
    total_amount: String(((index * 7) % 24) * 100 + 50),
    vendor,
    vendor_id: vendor.id,
  })
})

type Row = (typeof ROWS)[number]
const SORT_VALUES: Record<string, (row: Row) => number | string> = {
  total_amount: (row) => Number(row.total_amount),
  'vendor.name': (row) => row.vendor?.name ?? '',
  status: (row) => STATUSES.indexOf(row.status as (typeof STATUSES)[number]),
}

/** Server stand-in: without a `sortBy` the rows keep their seeded order, as before the fix. */
function answer(rows: Row[], params: URLSearchParams) {
  const value = SORT_VALUES[params.get('sortBy') ?? '']
  const matching = rows.filter(
    (row) =>
      (!params.get('status') || row.status === params.get('status')) &&
      (!params.get('search') || row.vendor_invoice_number.includes(params.get('search')!)),
  )
  if (!value) return matching
  const direction = params.get('order') === 'desc' ? -1 : 1
  return [...matching].sort((a, b) => direction * (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0))
}

const rowsOf = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function openList(page: Page, url: string, width = 1600) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await mockPurchaseInvoiceSummary(page)
  const requests = await mockCursorList(page, { path: '/api/purchase-invoices', rows: ROWS, filterRows: answer })
  await page.setViewportSize({ width, height: width < 768 ? 812 : 1000 })
  await new AutoCorePage(page, 'Eingangsrechnungen').navigate(url)
  return requests
}

const expectedNumbers = (query: string) =>
  answer(ROWS, new URLSearchParams(query))
    .slice(0, 10)
    .map((row) => row.vendor_invoice_number)

async function expectRowOrder(page: Page, numbers: string[], width = 1600) {
  await expect(rowsOf(page, width)).toHaveCount(numbers.length)
  await expect
    .poll(async () => (await rowsOf(page, width).allInnerTexts()).map((text) => /ER-\d{2}/.exec(text)?.[0]))
    .toEqual(numbers)
}

for (const { column, sortBy, name } of [
  { column: 'Gesamtbetrag', sortBy: 'total_amount', name: 'total' },
  { column: 'Lieferant', sortBy: 'vendor.name', name: 'vendor' },
  { column: 'Status', sortBy: 'status', name: 'status' },
]) {
  test(`AUT-3254 a click on ${column} sorts ascending and descending on the server`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openList(page, '/purchase-bills')
    const header = page.getByRole('columnheader').getByRole('button', { name: column, exact: true })

    await header.click()
    await expectRowOrder(page, expectedNumbers(`sortBy=${sortBy}&order=asc`))
    await testInfo.attach(`purchase-bills-sort-${name}-asc-de-1600`, { body: await page.screenshot(), contentType: 'image/png' })

    await header.click()
    await expectRowOrder(page, expectedNumbers(`sortBy=${sortBy}&order=desc`))
    await testInfo.attach(`purchase-bills-sort-${name}-desc-de-1600`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('AUT-3254 page 2 continues the total order and keeps status filter and search', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const filters = 'status=POSTED&search=ER-'
  const requests = await openList(page, '/purchase-bills?filter_status=POSTED&search=ER-&pageSize=5')
  await page.getByRole('columnheader').getByRole('button', { name: 'Gesamtbetrag', exact: true }).click()
  await expect(page).toHaveURL(/sortField=total_amount/)
  const all = answer(ROWS, new URLSearchParams(`${filters}&sortBy=total_amount&order=asc`)).map((row) => row.vendor_invoice_number)
  await expectRowOrder(page, all.slice(0, 5))

  await page.getByRole('button', { name: 'Weiter', exact: true }).click()

  await expectRowOrder(page, all.slice(5, 8))
  await expect(page).toHaveURL(/filter_status=POSTED/)
  await expect(page).toHaveURL(/search=ER-/)
  expect(Object.fromEntries(requests.list.at(-1)!.searchParams)).toMatchObject({
    page: '2',
    status: 'POSTED',
    search: 'ER-',
    sortBy: 'total_amount',
    order: 'asc',
  })
  expect(errors).toEqual([])
  await testInfo.attach('purchase-bills-sort-filtered-page-2-de-1600', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-3254 the internal number, which the server cannot sort, has no sort arrow', async ({ page }, testInfo) => {
  await openList(page, '/purchase-bills')
  await expect(rowsOf(page, 1600).first()).toBeVisible()

  const internalNumber = page.getByRole('columnheader', { name: 'Belegnr.' })
  await expect(internalNumber).toBeVisible()
  await expect(internalNumber.getByRole('button')).toHaveCount(0)
  await expect(internalNumber.locator('svg')).toHaveCount(0)
  await testInfo.attach('purchase-bills-sort-no-arrow-de-1600', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-3254 a sorted link orders the cards on a phone', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await openList(page, '/purchase-bills?sortField=total_amount&sortDirection=desc', 375)

  await expectRowOrder(page, expectedNumbers('sortBy=total_amount&order=desc'), 375)
  expect(errors).toEqual([])
  await testInfo.attach('purchase-bills-sort-total-desc-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
