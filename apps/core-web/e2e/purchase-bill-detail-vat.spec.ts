import { test, expect, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackFlowErrors } from './helpers/flow-errors'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'

const BILL_ID = 'bill-vat-1'
const COLUMNS = DE_FINANCE.columns
const TOTALS = DE_FINANCE.purchaseBills.detail.totals

async function mockBill(page: Page, lines: unknown[], total: string) {
  const bill = {
    ...createMockPurchaseBill({
      id: BILL_ID,
      vendor_invoice_number: 'UIA-ER-02',
      vendor: createMockVendor({ name: 'Teile GmbH' }),
      status: 'POSTED',
      total_amount: total,
      lines: lines as never,
    }),
    paid_amount: '0.00',
    open_amount: total,
    payments: [],
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bill) })
  })
}

async function openBill(page: Page) {
  await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${BILL_ID}`)
  await expect(page.getByRole('heading', { name: 'UIA-ER-02' })).toBeVisible()
}

const line = (over: Record<string, unknown>) => ({
  id: 'l1',
  purchase_invoice_id: BILL_ID,
  description: 'Bremsscheibe',
  quantity: '12.00',
  unit_price: '53.00',
  tax_rate: 20,
  line_total: '763.20',
  ...over,
})

test.describe('AUT-1532: Eingangsrechnung Detail mit Netto, USt und Brutto', () => {
  // Acceptance criterion: no new console or network errors while the new lines/totals UI renders.
  let flowErrors: ReturnType<typeof trackFlowErrors>
  test.beforeEach(({ page }) => {
    flowErrors = trackFlowErrors(page)
  })
  test.afterEach(() => {
    expect(flowErrors.consoleErrors, 'console errors').toEqual([])
    expect(flowErrors.failedResponses, 'failed purchase-invoice responses').toEqual([])
  })

  test('WHEN gebuchte Rechnung mit 12 x 53,00 THEN Zeile zeigt USt-Satz, Netto, Brutto und Summenblock', async ({ page }, testInfo) => {
    await mockBill(page, [line({})], '763.20')
    await openBill(page)

    const table = page.getByRole('table')
    for (const name of [COLUMNS.taxPercent, COLUMNS.netColumn, COLUMNS.grossColumn]) {
      await expect(table.getByRole('columnheader', { name })).toBeVisible()
    }
    const row = table.getByRole('row', { name: /Bremsscheibe/ })
    const taxIndex = (await table.getByRole('columnheader').allTextContents()).findIndex((text) => text.trim() === COLUMNS.taxPercent)
    await expect(row.getByRole('cell').nth(taxIndex)).toHaveText('20')
    await expect(row).toContainText('636,00')
    await expect(row).toContainText('763,20')

    const totals = page.getByLabel(TOTALS.title)
    await expect(totals).toContainText('127,20')
    await totals.scrollIntoViewIfNeeded()
    await testInfo.attach('purchase-bill-vat-totals-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN zwei Steuersätze THEN USt je Satz im Summenblock bei 375px ohne Seiten-Scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockBill(
      page,
      [line({}), line({ id: 'l2', description: 'Buch', quantity: '1.00', unit_price: '100.00', tax_rate: 10, line_total: '110.00' })],
      '873.20',
    )
    await openBill(page)

    const totals = page.getByLabel(TOTALS.title)
    await expect(totals).toContainText('127,20')
    await expect(totals).toContainText('10,00')
    await expect(totals).toContainText('873,20')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await totals.scrollIntoViewIfNeeded()
    await testInfo.attach('purchase-bill-vat-two-rates-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN Rechnung ohne Positionen THEN kein Summenblock', async ({ page }, testInfo) => {
    await mockBill(page, [], '0.00')
    await openBill(page)

    await expect(page.getByLabel(TOTALS.title)).toHaveCount(0)
    await testInfo.attach('purchase-bill-vat-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
