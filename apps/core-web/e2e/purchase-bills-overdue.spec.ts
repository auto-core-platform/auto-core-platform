import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { trackErrors } from './utils/track-errors'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'

/** AUT-1530: posted, unpaid bills show "Überfällig (n Tage)" / "Fällig in n Tagen"; drafts and paid bills never do. */

/** Calendar day in Europe/Vienna shifted by `offsetDays` (the app counts days in that zone). */
function viennaDay(offsetDays: number): string {
  const today = formatLocalDateInZone(new Date(), 'Europe/Vienna')
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

const vendor = createMockVendor({ id: 'v-due', name: 'Lieferant Eins' })
const withAmounts = (open: string, paid: string) => ({ open_amount: open, paid_amount: paid, total_amount: '100.00' })
const OVERDUE = { ...createMockPurchaseBill({ id: 'pi-overdue', vendor_invoice_number: 'UIA-ER-02', vendor, status: 'POSTED', due_date: viennaDay(-5) }), ...withAmounts('100.00', '0.00') }
const SOON = { ...createMockPurchaseBill({ id: 'pi-soon', vendor_invoice_number: 'ER-SOON', vendor, status: 'POSTED', due_date: viennaDay(2) }), ...withAmounts('100.00', '0.00') }
const PAID = { ...createMockPurchaseBill({ id: 'pi-paid', vendor_invoice_number: 'ER-PAID', vendor, status: 'PAID', due_date: viennaDay(-5) }), ...withAmounts('0.00', '100.00') }
const DRAFT = { ...createMockPurchaseBill({ id: 'pi-draft', vendor_invoice_number: 'ER-DRAFT', vendor, status: 'DRAFT', due_date: viennaDay(-5) }), ...withAmounts('100.00', '0.00') }

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Eingangsrechnungen overdue (AUT-1530) at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('list marks overdue and due-soon posted bills, never paid or draft', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockCursorList(page, { path: '/api/purchase-invoices', rows: [OVERDUE, SOON, PAID, DRAFT] })
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')

      const rows = rowLocator(page, viewport.width)
      await expect(rows).toHaveCount(4)
      await expect(rows.filter({ hasText: 'UIA-ER-02' })).toContainText('Überfällig (5 Tage)')
      await expect(rows.filter({ hasText: 'ER-SOON' })).toContainText('Fällig in 2 Tagen')
      await expect(rows.filter({ hasText: 'ER-PAID' }).getByTestId('purchase-bill-due-badge')).toHaveCount(0)
      await expect(rows.filter({ hasText: 'ER-DRAFT' }).getByTestId('purchase-bill-due-badge')).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-overdue-list-de-${viewport.width}`, page)
    })

    test('detail shows the overdue badge next to the due date', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/pi-overdue'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...OVERDUE, payments: [] }) }),
      )
      await new AutoCorePage(page, 'Rechnung').navigate('/purchase-bills/pi-overdue')

      await expect(page.getByRole('heading', { name: 'UIA-ER-02' })).toBeVisible()
      await expect(page.getByTestId('purchase-bill-due-badge')).toHaveText('Überfällig (5 Tage)')
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bill-detail-overdue-de-${viewport.width}`, page)
    })
  })
}
