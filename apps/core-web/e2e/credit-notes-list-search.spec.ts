import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCreditNote } from './utils/mock-factories'

/** AUT-1341: the credit note list shows customer and original invoice and finds a note by either. */
const ROWS = [
  createMockCreditNote({
    id: 'cn-1',
    creditNumber: 'CN-2026-0001',
    status: 'FINALIZED',
    originalInvoiceId: 'inv-9',
    originalInvoiceNumber: 'RE-2026-0009',
    customerName: 'Markus Gruber',
  }),
  createMockCreditNote({
    id: 'cn-2',
    creditNumber: 'CN-2026-0002',
    status: 'FINALIZED',
    originalInvoiceId: 'inv-10',
    originalInvoiceNumber: 'RE-2026-0010',
    customerName: 'Anna Berger',
  }),
]

/** Mirrors the server: search hits the invoice number or the customer name. */
const filterRows = (rows: typeof ROWS, params: URLSearchParams) => {
  const search = (params.get('search') ?? '').toLowerCase()
  if (!search) return rows
  return rows.filter(
    (row) =>
      (row.originalInvoiceNumber ?? '').toLowerCase().includes(search) ||
      (row.customerName ?? '').toLowerCase().includes(search),
  )
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Credit note list search (AUT-1341)', () => {
  test('WHEN the list opens THEN customer and a link to the original invoice show', async ({ page }, testInfo) => {
    await mockCursorList(page, { path: '/api/credit-notes', rows: ROWS, filterRows })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes')

    await expect(page.getByText('Markus Gruber').first()).toBeVisible()
    const link = page.getByRole('link', { name: 'RE-2026-0009' }).first()
    await expect(link).toHaveAttribute('href', '/sales/invoices/inv-9')
    await attach(testInfo, 'credit-notes-customer-invoice-de-1280', page)
  })

  for (const term of ['RE-2026-0009', 'Gruber']) {
    test(`WHEN searching "${term}" THEN only CN-2026-0001 is found`, async ({ page }, testInfo) => {
      await mockCursorList(page, { path: '/api/credit-notes', rows: ROWS, filterRows })
      await page.setViewportSize({ width: 375, height: 812 })
      await new AutoCorePage(page, 'Gutschriften').navigate(`/finance/credit-notes?search=${term}`)

      await expect(page.getByText('CN-2026-0001').first()).toBeVisible()
      await expect(page.getByText('CN-2026-0002')).toHaveCount(0)
      await attach(testInfo, `credit-notes-search-${term.toLowerCase()}-de-375`, page)
    })
  }

  test('WHEN nothing matches THEN the empty state shows', async ({ page }, testInfo) => {
    await mockCursorList(page, { path: '/api/credit-notes', rows: ROWS, filterRows })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes?search=zzz-none')

    await expect(page.getByText('CN-2026-0001')).toHaveCount(0)
    await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer')
    await attach(testInfo, 'credit-notes-search-empty-de-1280', page)
  })
})
