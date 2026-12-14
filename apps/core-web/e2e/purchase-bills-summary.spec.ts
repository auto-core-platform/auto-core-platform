import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { trackErrors } from './utils/track-errors'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'

/** AUT-1531: header sums of the bill list (open, overdue, due in 7 days); each tile applies its filter. */
/** Calendar day in Europe/Vienna shifted by `offsetDays`, the zone the API counts days in. */
function viennaDay(offsetDays: number): string {
  const date = new Date(`${formatLocalDateInZone(new Date(), 'Europe/Vienna')}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

const VENDOR = createMockVendor({ id: 'v-sum', name: 'Lieferant Summen' })
const amounts = (total: string) => ({ total_amount: total, open_amount: total, paid_amount: '0.00' })
const ROWS = [
  { ...createMockPurchaseBill({ id: 'pi-overdue', vendor_invoice_number: 'SUM-OVERDUE', status: 'POSTED', due_date: viennaDay(-5), vendor: VENDOR }), ...amounts('763.20') },
  { ...createMockPurchaseBill({ id: 'pi-soon', vendor_invoice_number: 'SUM-SOON', status: 'POSTED', due_date: viennaDay(3), vendor: VENDOR }), ...amounts('200.00') },
  { ...createMockPurchaseBill({ id: 'pi-draft', vendor_invoice_number: 'SUM-DRAFT', status: 'DRAFT', due_date: viennaDay(-5), vendor: VENDOR }), ...amounts('50.00') },
]
const SUMMARY = {
  open: { count: 2, amount: '963.20' },
  overdue: { count: 1, amount: '763.20' },
  due_soon: { count: 1, amount: '200.00' },
}

async function mockApi(page: Page, summary: { status: number; body: unknown } = { status: 200, body: SUMMARY }) {
  const requests = await mockCursorList(page, {
    path: '/api/purchase-invoices',
    rows: ROWS,
    filterRows: (rows, params) => {
      const due = params.get('due')
      const status = params.get('status')
      return rows.filter(
        (row) =>
          (!status || row.status === status) &&
          (!due || (row.id === (due === 'overdue' ? 'pi-overdue' : 'pi-soon'))),
      )
    },
  })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  await mockPurchaseInvoiceSummary(page, summary.body, summary.status)
  return requests
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Eingangsrechnungen Summen (AUT-1531) at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('header shows open, overdue and due-in-7-days sums', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')

      await expect(page.getByTestId('purchase-bill-summary-open')).toContainText('963,20')
      await expect(page.getByTestId('purchase-bill-summary-overdue')).toContainText('763,20')
      await expect(page.getByTestId('purchase-bill-summary-due_soon')).toContainText('Fällig in 7 Tagen')
      await expect(page.getByTestId('purchase-bill-summary-due_soon')).toContainText('200,00')
      const box = await page.getByTestId('purchase-bill-summary-open').boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-summary-sums-de-${viewport.width}`, page)
    })

    test('clicking the overdue tile filters the list to overdue bills', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests = await mockApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')
      await page.getByTestId('purchase-bill-summary-overdue').click()

      await expect(page.getByTestId('purchase-bill-summary-overdue')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByText('SUM-OVERDUE').first()).toBeVisible()
      await expect(page.getByText('SUM-SOON')).toHaveCount(0)
      expect(requests.list.at(-1)?.searchParams.get('due')).toBe('overdue')
      expect(requests.list.at(-1)?.searchParams.get('status')).toBe('POSTED')
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-summary-overdue-filter-de-${viewport.width}`, page)
    })

    test('a second click on the active tile clears the filter', async ({ page }, testInfo) => {
      const requests = await mockApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')
      await page.getByTestId('purchase-bill-summary-due_soon').click()
      await expect(page.getByText('SUM-SOON').first()).toBeVisible()
      await expect(page.getByText('SUM-OVERDUE')).toHaveCount(0)
      expect(requests.list.at(-1)?.searchParams.get('due')).toBe('due_soon')
      await page.getByTestId('purchase-bill-summary-due_soon').click()

      await expect(page.getByTestId('purchase-bill-summary-due_soon')).toHaveAttribute('aria-pressed', 'false')
      await expect(page.getByText('SUM-OVERDUE').first()).toBeVisible()
      await expect(page.getByText('SUM-SOON').first()).toBeVisible()
      expect(requests.list.at(-1)?.searchParams.has('due')).toBe(false)
      await page.mouse.move(0, 0)
      await attach(testInfo, `purchase-bills-summary-filter-cleared-de-${viewport.width}`, page)
    })

    test('a status chip after a tile drops the due filter and lists that status', async ({ page }, testInfo) => {
      const requests = await mockApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')
      await page.getByTestId('purchase-bill-summary-overdue').click()
      await expect(page.getByText('SUM-DRAFT')).toHaveCount(0)
      await page.getByTestId('status-quick-filter-DRAFT').click()

      await expect(page.getByText('SUM-DRAFT').first()).toBeVisible()
      await expect(page.getByText('SUM-OVERDUE')).toHaveCount(0)
      await expect(page.getByTestId('purchase-bill-summary-overdue')).toHaveAttribute('aria-pressed', 'false')
      expect(requests.list.at(-1)?.searchParams.has('due')).toBe(false)
      expect(requests.list.at(-1)?.searchParams.get('status')).toBe('DRAFT')
      await attach(testInfo, `purchase-bills-summary-status-chip-de-${viewport.width}`, page)
    })

    test('when the summary fails the tiles give way to a short message', async ({ page }, testInfo) => {
      await mockApi(page, { status: 500, body: { message: 'boom' } })
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')

      await expect(page.getByText('Summen konnten nicht geladen werden')).toBeVisible()
      await expect(page.getByText('SUM-OVERDUE').first()).toBeVisible()
      await attach(testInfo, `purchase-bills-summary-error-de-${viewport.width}`, page)
    })

    test('with no open bills every tile shows zero', async ({ page }, testInfo) => {
      const zero = { count: 0, amount: '0.00' }
      await mockApi(page, { status: 200, body: { open: zero, overdue: zero, due_soon: zero } })
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')

      await expect(page.getByTestId('purchase-bill-summary-open')).toContainText('0,00')
      await expect(page.getByTestId('purchase-bill-summary-overdue')).toContainText('0 Rechnungen')
      await attach(testInfo, `purchase-bills-summary-empty-de-${viewport.width}`, page)
    })
  })
}
