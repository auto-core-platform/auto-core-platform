import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { addDays, format } from 'date-fns'
import { DE_FINANCE } from './helpers/de-finance'
import { trackFlowErrors } from './helpers/flow-errors'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-3255: the copy of a cancelled bill keeps its Skonto through posting and payment (synthetic data). */
const BILL_ID = 'bill-skonto-3255'
const DRAFT_ID = 'bill-skonto-3255-copy'
const VENDOR_ID = 'vendor-skonto-3255'
const OTHER_VENDOR_ID = 'vendor-skonto-3255-other'
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const

const invoiceDate = format(new Date(), 'yyyy-MM-dd')
const deadline = format(addDays(new Date(), 9), 'yyyy-MM-dd')
const germanDeadline = format(addDays(new Date(), 9), 'dd.MM.yyyy')

type Snapshot = { skonto_percent: string | null; skonto_deadline: string | null }

/**
 * Stateful mock: the copy starts with the given stored Skonto, saving stores what the form sends. The supplier
 * now grants 2 % while the bill was saved with 3 %, so a recalculated value is visible.
 */
async function mockCopy(page: Page, stored: Snapshot) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile GmbH', skonto_days: 14, skonto_percent: '2.00' })
  const other = createMockVendor({ id: OTHER_VENDOR_ID, name: 'Filter AG', skonto_days: 7, skonto_percent: '1.00' })
  const state = { status: 'DRAFT', vendor, ...stored }
  const saved: Array<Record<string, unknown>> = []
  const bill = (id: string, status: string, snapshot: Snapshot, supplier = vendor) => ({
    ...createMockPurchaseBill({
      id,
      vendor: supplier,
      vendor_id: supplier.id,
      vendor_invoice_number: 'UIA-ER-03',
      status: status as 'DRAFT',
      total_amount: '1200.00',
      lines: [
        { id: 'l1', purchase_invoice_id: id, description: 'Bremsscheiben', quantity: '1.00', unit_price: '1000.00', tax_rate: 20, line_total: '1000.00' },
      ],
    }),
    invoice_date: `${invoiceDate}T00:00:00.000Z`,
    due_date: `${format(addDays(new Date(), 30), 'yyyy-MM-dd')}T00:00:00.000Z`,
    paid_amount: '0.00',
    open_amount: '1200.00',
    payments: [],
    ...snapshot,
  })
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const route = (path: string, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill(json(body())))

  await route('/api/vendors', () => createMockListResponse([vendor, other]))
  await route(`/api/vendors/${OTHER_VENDOR_ID}`, () => other)
  await route(`/api/vendors/${OTHER_VENDOR_ID}/unbilled-receipts`, () => [])
  await route(`/api/vendors/${VENDOR_ID}`, () => vendor)
  await route(`/api/vendors/${VENDOR_ID}/unbilled-receipts`, () => [])
  await route('/api/inventory', () => createMockListResponse([]))
  await route(`/api/purchase-invoices/${BILL_ID}`, () => bill(BILL_ID, 'CANCELLED', { skonto_percent: '3.00', skonto_deadline: deadline }))
  await route(`/api/purchase-invoices/${BILL_ID}/copy-as-draft`, () => bill(DRAFT_ID, 'DRAFT', state))
  await route(`/api/purchase-invoices/${DRAFT_ID}/post`, () => {
    state.status = 'POSTED'
    return bill(DRAFT_ID, state.status, state)
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${DRAFT_ID}`), async (r) => {
    if (r.request().method() !== 'GET') {
      const body = r.request().postDataJSON() as { vendorId: string; skontoPercent: number | null; skontoDeadline: string | null }
      saved.push(body)
      state.vendor = body.vendorId === OTHER_VENDOR_ID ? other : vendor
      state.skonto_percent = body.skontoPercent == null ? null : String(body.skontoPercent)
      state.skonto_deadline = body.skontoDeadline
    }
    await r.fulfill(json(bill(DRAFT_ID, state.status, state, state.vendor)))
  })
  return { saved }
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const viewport of VIEWPORTS) {
  test.describe(`Skonto of a copied bill (AUT-3255) ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN stornierte Rechnung kopiert und gebucht THEN Zahlungsdialog schlägt 3 % Skonto vor', async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      const { saved } = await mockCopy(page, { skonto_percent: '3.00', skonto_deadline: deadline })
      await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${BILL_ID}`)
      await page.getByRole('button', { name: DE_FINANCE.purchaseBills.cancel.copyAsDraft }).click()

      const hint = page.getByTestId('bill-skonto-hint')
      await expect(hint).toContainText(`Skonto bis ${germanDeadline}: 3 %`)
      await expect(hint).toContainText('36,00')
      expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
      await hint.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `copy-draft-skonto-kept-de-${viewport.width}`)

      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).click()
      await page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid }).click()
      const dialog = page.getByRole('dialog', { name: DE_FINANCE.purchaseBills.payment.title })
      await expect(dialog.getByLabel(DE_FINANCE.purchaseBills.payment.amount)).toHaveValue('1164,00')
      await expect(dialog.getByLabel(DE_FINANCE.purchaseBills.payment.discount)).toHaveValue('36,00')
      await attach(page, testInfo, `copy-posted-payment-skonto-de-${viewport.width}`)

      expect(saved.at(-1)).toMatchObject({ skontoPercent: 3, skontoDeadline: deadline })
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test('WHEN der Entwurf kein Skonto gespeichert hat THEN zeigt das Formular keines', async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      await mockCopy(page, { skonto_percent: null, skonto_deadline: null })
      await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${DRAFT_ID}`)

      await expect(page.locator('input[value="UIA-ER-03"]')).toBeVisible()
      // the supplier (2 % Skonto) is loaded, yet nothing is calculated from it
      await expect(page.getByRole('combobox').filter({ hasText: 'Teile GmbH' })).toBeVisible()
      await expect(page.getByTestId('bill-skonto-hint')).toHaveCount(0)
      // the field right above the place of the Skonto line, so the screenshot shows that it is missing
      await page.locator('#documentTotal').scrollIntoViewIfNeeded()
      await attach(page, testInfo, `draft-without-skonto-de-${viewport.width}`)
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })

    test('WHEN der Lieferant gewechselt wird THEN speichert und zeigt der Entwurf dessen Skonto', async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      const { saved } = await mockCopy(page, { skonto_percent: '3.00', skonto_deadline: deadline })
      await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${DRAFT_ID}`)
      const hint = page.getByTestId('bill-skonto-hint')
      await expect(hint).toContainText('3 %')

      await page.getByRole('combobox').filter({ hasText: 'Teile GmbH' }).click()
      await page.getByRole('option', { name: 'Filter AG' }).click()
      // the draft has a line, so the change asks for confirmation
      await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.purchaseBills.form.changeVendorAction }).click()

      const expected = { vendorId: OTHER_VENDOR_ID, skontoPercent: 1, skontoDeadline: format(addDays(new Date(), 7), 'yyyy-MM-dd') }
      await expect.poll(() => saved.at(-1)).toMatchObject(expected)
      await page.reload()
      await expect(hint).toContainText(`Skonto bis ${format(addDays(new Date(), 7), 'dd.MM.yyyy')}: 1 %`)
      await hint.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `draft-supplier-changed-skonto-de-${viewport.width}`)
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  })
}
