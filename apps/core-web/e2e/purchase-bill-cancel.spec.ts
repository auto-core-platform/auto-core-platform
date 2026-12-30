import { test, expect, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { contentClippedByAncestor, controlsShorterThan44, pageOverflow, PHONE_WIDTHS } from './utils/phone-layout'

const BILL_ID = 'bill-cancel-1'
const DRAFT_ID = 'bill-draft-copy'
const COUNTER_ENTRY_ID = 'bill-counter-entry-1'
const CANCEL = DE_FINANCE.purchaseBills.cancel
const COUNTER_ENTRY = DE_FINANCE.purchaseBills.counterEntry
const USER = { id: 'u1', firstName: 'Anna', lastName: 'Buchhalter', email: 'anna@example.com' }
const LINES = [
  { id: 'l1', purchase_invoice_id: BILL_ID, description: 'Bremsbeläge vorne', quantity: '2.00', unit_price: '50.00', tax_rate: 20, line_total: '100.00' },
]

type Options = { status?: 'POSTED' | 'PAID'; activePayment?: boolean; rejectCancelWith?: string }

/** Stateful mock of one bill: cancelling flips the status like the server does, the copy answers with a draft. */
async function mockBill(page: Page, options: Options = {}) {
  const vendor = createMockVendor({ name: 'Teile GmbH' })
  const state = { status: options.status ?? 'POSTED', reason: null as string | null, cancelledAt: null as string | null }
  const requests: { cancel: unknown[]; copy: number; counterEntry: unknown[] } = { cancel: [], copy: 0, counterEntry: [] }
  const payments = options.activePayment || options.status === 'PAID'
    ? [{
        id: 'pay-1', paid_at: '2026-12-01T00:00:00.000Z', amount: '100.00', discount_amount: '0.00', note: null,
        recorded_by_user: USER, cancelled_at: null, cancelled_by_user: null, cancel_reason: null, createdAt: '2026-12-01T00:00:00.000Z',
      }]
    : []
  const view = () => ({
    ...createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'UIA-ER-02', vendor, status: state.status, total_amount: '100.00', lines: LINES }),
    invoice_date: '2026-11-14',
    paid_amount: payments.length ? '100.00' : '0.00',
    open_amount: payments.length ? '0.00' : '100.00',
    payments,
    cancelled_at: state.cancelledAt,
    cancelled_by_user: state.cancelledAt ? USER : null,
    cancel_reason: state.reason,
  })
  const counterEntryView = (invoiceDate = '2026-12-01', reason = 'Zahlendreher') => ({
    ...createMockPurchaseBill({
      id: COUNTER_ENTRY_ID,
      vendor_invoice_number: 'STORNO-UIA-ER-02',
      vendor,
      status: 'POSTED',
      total_amount: '-100.00',
      lines: [{ ...LINES[0], id: 'l-rev-1', purchase_invoice_id: COUNTER_ENTRY_ID, quantity: '-2.00', line_total: '-100.00' }],
    }),
    invoice_date: invoiceDate,
    due_date: invoiceDate,
    paid_amount: '0.00',
    open_amount: '0.00',
    payments: [],
    reverses_invoice_id: BILL_ID,
    reverses_invoice: { id: BILL_ID, invoice_number: 'ER-2026-0002', vendor_invoice_number: 'UIA-ER-02' },
    cancel_reason: reason,
  })
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

  // The vendor lookup behind the combobox and the receipts released by the cancel (AUT-1539).
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), async (route) => {
    await route.fulfill(json(createMockListResponse([vendor])))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/unbilled-receipts`), async (route) => {
    const released = state.status === 'CANCELLED'
    await route.fulfill(json(released ? [{
      purchaseOrderItemId: 'poi-1', purchaseOrderId: 'po-1', purchaseOrderNumber: 'PO-2026-001',
      catalogItemId: 'cat-1', catalogItemName: 'Bremsbeläge vorne', quantityReceived: 2, quantityInvoiced: 2,
      quantityBilledElsewhere: 2, quantityPending: 0, lastUnitCost: 50, unit: 'pcs',
      deliveries: [{ receivedOn: '2026-11-28', deliveryNoteNumber: null, quantity: 2 }],
    }] : []))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/cancel`), async (route) => {
    const body = JSON.parse(route.request().postData() || '{}')
    requests.cancel.push(body)
    if (options.rejectCancelWith) {
      const locked = options.rejectCancelWith === 'FISCAL_PERIOD_LOCKED'
      await route.fulfill(
        json(
          { code: options.rejectCancelWith, message: 'x', ...(locked ? { lockDay: '2026-11-30' } : {}) },
          locked ? 422 : 400,
        ),
      )
      return
    }
    state.status = 'CANCELLED' as never
    state.reason = body.reason
    state.cancelledAt = new Date().toISOString()
    await route.fulfill(json(view()))
  })
  let lastCounterEntry = counterEntryView()
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/counter-entry`), async (route) => {
    const body = JSON.parse(route.request().postData() || '{}')
    requests.counterEntry.push(body)
    lastCounterEntry = counterEntryView(body.invoiceDate, body.reason)
    await route.fulfill(json(lastCounterEntry, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${COUNTER_ENTRY_ID}`), async (route) => {
    await route.fulfill(json(lastCounterEntry))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/copy-as-draft`), async (route) => {
    requests.copy += 1
    await route.fulfill(json({ ...view(), id: DRAFT_ID, status: 'DRAFT', cancelled_at: null, cancel_reason: null }, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${DRAFT_ID}`), async (route) => {
    await route.fulfill(json({ ...view(), id: DRAFT_ID, status: 'DRAFT', cancelled_at: null, cancel_reason: null }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), async (route) => {
    await route.fulfill(json(view()))
  })
  return { requests }
}

async function openBill(page: Page) {
  await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${BILL_ID}`)
  await expect(page.getByRole('heading', { name: 'UIA-ER-02' })).toBeVisible()
}

test.describe('AUT-1539: Gebuchte Eingangsrechnung stornieren und als Entwurf kopieren', () => {
  // Acceptance criterion: no console or network errors in the tested flow.
  let problems: string[] = []
  test.beforeEach(({ page }) => {
    problems = []
    page.on('console', (message) => {
      // Resource failures carry no URL here; unmocked shell endpoints answer 502 without a backend.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        problems.push(`console: ${message.text()}`)
      }
    })
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.status() >= 400 && response.url().includes('/api/purchase-invoices') && !response.url().endsWith('/cancel')) {
        problems.push(`${response.status()} ${response.url()}`)
      }
    })
  })
  test.afterEach(() => {
    expect(problems, 'console, page and purchase-invoice network errors').toEqual([])
  })

  test('WHEN gebuchte, unbezahlte Rechnung mit Grund storniert THEN Status Storniert und Verlauf zeigt wer, wann, warum', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page)
    await openBill(page)

    await page.getByRole('button', { name: CANCEL.action }).click()
    const dialog = page.getByRole('dialog', { name: CANCEL.title })
    await dialog.getByRole('button', { name: CANCEL.confirm }).click()
    await expect(dialog.getByRole('alert')).toContainText(CANCEL.reasonRequired)
    expect(requests.cancel).toHaveLength(0)
    await testInfo.attach('purchase-bill-cancel-reason-required-de', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel(CANCEL.reason).fill('Zahlendreher in der Nummer')
    await dialog.getByRole('button', { name: CANCEL.confirm }).click()

    const history = page.getByTestId('purchase-bill-history')
    await expect(history).toContainText('Anna Buchhalter')
    await expect(history).toContainText('Zahlendreher in der Nummer')
    await expect(page.getByRole('button', { name: CANCEL.action })).toHaveCount(0)
    await expect(page.getByRole('button', { name: DE_FINANCE.actions.markAsPaid })).toHaveCount(0)
    expect(requests.cancel).toEqual([{ reason: 'Zahlendreher in der Nummer' }])
    // full page: the history card sits below the fold of the viewport
    await testInfo.attach('purchase-bill-cancelled-history-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN Als Entwurf kopieren THEN der neue Entwurf mit Kopf und Positionen öffnet sich', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page)
    await openBill(page)
    await page.getByRole('button', { name: CANCEL.action }).click()
    const dialog = page.getByRole('dialog', { name: CANCEL.title })
    await dialog.getByLabel(CANCEL.reason).fill('Zahlendreher')
    await dialog.getByRole('button', { name: CANCEL.confirm }).click()
    await expect(page.getByTestId('purchase-bill-history')).toBeVisible()

    await page.getByRole('button', { name: CANCEL.copyAsDraft }).click()

    await expect(page).toHaveURL(new RegExp(`/purchase-bills/${DRAFT_ID}$`))
    await expect(page.locator('input[value="UIA-ER-02"]')).toBeVisible()
    await expect(page.locator('input[value="Bremsbeläge vorne"]')).toBeVisible()
    // supplier carried over, and the released receipt is selectable again
    await expect(page.getByRole('combobox').filter({ hasText: 'Teile GmbH' })).toBeVisible()
    await expect(page.getByText('Gelieferte, noch nicht berechnete Ware: 1 Bestellung')).toBeVisible()
    expect(requests.copy).toBe(1)
    await testInfo.attach('purchase-bill-copied-as-draft-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN der Server das Stornieren ablehnt THEN der übersetzte Fehler steht im Dialog', async ({ page }, testInfo) => {
    await mockBill(page, { rejectCancelWith: 'PURCHASE_INVOICE_NOT_CANCELLABLE' })
    await openBill(page)

    await page.getByRole('button', { name: CANCEL.action }).click()
    const dialog = page.getByRole('dialog', { name: CANCEL.title })
    await dialog.getByLabel(CANCEL.reason).fill('Zahlendreher')
    await dialog.getByRole('button', { name: CANCEL.confirm }).click()

    await expect(dialog.getByRole('alert')).toContainText('Nur gebuchte, nicht bezahlte Rechnungen lassen sich stornieren.')
    await testInfo.attach('purchase-bill-cancel-server-error-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2878: WHEN der Monat gesperrt ist THEN nennt der Dialog Sperrdatum und nächsten Schritt und erstellt die Gegenbuchung im offenen Monat', async ({ page }, testInfo) => {
    const { requests } = await mockBill(page, { rejectCancelWith: 'FISCAL_PERIOD_LOCKED' })
    await openBill(page)

    await page.getByRole('button', { name: CANCEL.action }).click()
    const dialog = page.getByRole('dialog', { name: CANCEL.title })
    await dialog.getByLabel(CANCEL.reason).fill('Zahlendreher')
    await dialog.getByRole('button', { name: CANCEL.confirm }).click()

    await expect(dialog.getByRole('alert')).toContainText('Sperrdatum 30.11.2026')
    await expect(dialog.getByRole('alert')).toContainText(CANCEL.periodLockedHint)
    const dateInput = dialog.getByLabel(COUNTER_ENTRY.dateLabel)
    await expect(dateInput).toHaveValue('01.12.2026')
    await testInfo.attach('purchase-bill-cancel-period-locked-de', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: COUNTER_ENTRY.confirm }).click()
    await expect(page).toHaveURL(new RegExp(`/purchase-bills/${COUNTER_ENTRY_ID}$`))
    await expect(page.getByRole('heading', { name: 'STORNO-UIA-ER-02' })).toBeVisible()
    await expect(page.getByTestId('purchase-bill-history')).toContainText('ER-2026-0002')
    expect(requests.counterEntry).toEqual([{ invoiceDate: '2026-12-01', reason: 'Zahlendreher' }])
  })

  test('WHEN die Rechnung bezahlt ist THEN gibt es keinen Storno-Button, aber den Hinweis', async ({ page }, testInfo) => {
    await mockBill(page, { status: 'PAID' })
    await openBill(page)

    await expect(page.getByRole('button', { name: CANCEL.action })).toHaveCount(0)
    await page.getByTestId('purchase-bill-cancel-hint').click()
    await expect(page.getByText(CANCEL.paidHint).first()).toBeVisible()
    await testInfo.attach('purchase-bill-paid-no-cancel-hint-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Storno-Dialog auf 375px und 390px THEN kein Seiten-Scroll und Eingaben mindestens 44px', async ({ page }, testInfo) => {
    await mockBill(page)
    for (const width of PHONE_WIDTHS) {
      await test.step(`Storno-Dialog auf ${width}px`, async () => {
        await page.setViewportSize({ width, height: 812 })
        await openBill(page)

        expect(await pageOverflow(page), 'bill page before the dialog').toBeLessThanOrEqual(0)
        await page.getByRole('button', { name: CANCEL.action }).click()
        const dialog = page.getByRole('dialog', { name: CANCEL.title })
        expect(await controlsShorterThan44(dialog), 'controls under 44px').toEqual([])
        expect(await contentClippedByAncestor(dialog), 'clipped content').toEqual([])
        expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
        await testInfo.attach(`purchase-bill-cancel-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })
})
