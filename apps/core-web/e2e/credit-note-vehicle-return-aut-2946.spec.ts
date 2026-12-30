import { expect, test, type Locator, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }

/** AUT-2946: after a full credit note of a vehicle sale the page offers to take the vehicle back into stock. */
const INVOICE_ID = 'inv-2946'
const NOTE_ID = 'cn-2946'
const ITEM_ID = 'item-2946'
const SALE_ID = 'sale-2946'
const TAKE_BACK = 'vehicleSale.reverse'
const LINES = [{ originalItemId: ITEM_ID, remainingQuantity: '0.000', remainingNet: '0.00', remainingTax: '0.00', remainingGross: '0.00' }]

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0074',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '16583.33',
  total_tax: '3316.67',
  total_gross: '19900.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-2946',
  vehicle_sale_id: SALE_ID,
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2946', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [{ id: ITEM_ID, description: 'Peugeot 3008', quantity: '1', unit_price: '16583.33', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '16583.33', revenue_group_name: 'Vehicles' }],
}

const reversalStatus = (over: Record<string, unknown> = {}) => ({
  saleId: SALE_ID,
  saleNumber: 'VS-2026-0001',
  vehicleId: 'veh-2946',
  status: 'INVOICED',
  eligible: true,
  blockedCode: null,
  tradeIn: null,
  ...over,
})

async function open(page: Page, lang: 'de' | 'en', width: number, state: { current: Record<string, unknown> }, role?: 'ACCOUNTING') {
  await page.setViewportSize({ width, height: 900 })
  if (role) {
    await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill({
        json: {
          userId: 'user-acct',
          email: 'acct@example.com',
          tenantId: 'tenant-1',
          activeRole: role,
          activeSiteId: 'site-1',
          defaultLocale: lang,
          preferredLocale: null,
          customFieldsEnabled: false,
          memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
        },
      }),
    )
  }
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext({ remainingLines: LINES }) }),
  )
  const note = createMockCreditNote({
    id: NOTE_ID,
    originalInvoiceId: INVOICE_ID,
    status: 'FINALIZED',
    creditNumber: 'CN-2026-0025',
    reason: lang === 'de' ? 'Rücktritt' : 'Withdrawal',
    totalNet: '16583.33',
    totalTax: '3316.67',
    totalGross: '19900.00',
    originalInvoiceNumber: 'RE-2026-0074',
    customerName: 'Jane Doe',
    pdfGeneratedAt: '2026-09-22T10:00:00.000Z',
    items: [{ id: 'ci-1', originalInvoiceItemId: ITEM_ID, quantity: '1.000', snapshot: null }],
    remainingLines: LINES,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${NOTE_ID}`), (route) => route.fulfill({ json: note }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/reversal`), (route) => route.fulfill({ json: state.current }))
  await page.goto(`/finance/credit-notes/${NOTE_ID}`)
}

/** Centers the box in the viewport (with room below it) so the fixed phone nav does not cover its text. */
async function showMidScreen(page: Page, box: Locator) {
  await page.evaluate(() => {
    document.body.style.paddingBottom = '600px'
  })
  await box.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect(box).toBeInViewport({ ratio: 1 })
}

for (const width of [1280, 375]) {
  test(`WHEN a vehicle sale is fully credited (${width}px) THEN one click and a confirmation take the vehicle back and the page says so`, async ({ page }, testInfo) => {
    const state = { current: reversalStatus() }
    let reverseCalls = 0
    await open(page, 'de', width, state)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/reverse`), (route) => {
      reverseCalls += 1
      state.current = reversalStatus({ status: 'REVERSED', eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_NOT_INVOICED' })
      return route.fulfill({ json: state.current })
    })
    const h = deFinance.creditNotes.detail.vehicleReturn

    const box = page.getByTestId('credit-note-vehicle-return-hint')
    await expect(box).toContainText('VS-2026-0001')
    const record = new RecordPagePOM(page)
    const button = await record.step(TAKE_BACK)
    await expect(button).toHaveText(h.action)
    if (width < 640) expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach(`vehicle-return-offered-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await button.click()
    await expect(page.getByRole('button', { name: h.confirm })).toBeVisible()
    expect(reverseCalls).toBe(0)
    await testInfo.attach(`vehicle-return-confirm-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: h.confirm }).click()
    await expect(page.getByTestId('credit-note-vehicle-return-done')).toContainText('VS-2026-0001')
    await record.expectNotOffered(TAKE_BACK)
    expect(reverseCalls).toBe(1)
    await testInfo.attach(`vehicle-return-done-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN the sale had a trade-in THEN the take-back dialog asks what happens to that car (AUT-4418)', async ({ page }, testInfo) => {
  const tradeIn = { vehicleLabel: '2016 Skoda Octavia', returnBlockedCode: 'VEHICLE_PURCHASE_REVERSAL_RESERVED' }
  await open(page, 'de', 375, { current: reversalStatus({ tradeIn }) })
  let sent: unknown
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/reverse`), (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: reversalStatus({ status: 'REVERSED', eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_NOT_INVOICED' }) })
  })
  const h = deFinance.creditNotes.detail.vehicleReturn
  await new RecordPagePOM(page).run(TAKE_BACK)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('radio', { name: h.tradeIn.keep })).toBeChecked()
  await expect(dialog.getByRole('radio', { name: h.tradeIn.return })).toBeDisabled()
  await expect(dialog.getByText(h.tradeIn.blocked.reserved)).toBeVisible()
  const confirm = dialog.getByRole('button', { name: h.confirm })
  await expect.poll(async () => Math.round((await confirm.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('vehicle-return-trade-in-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await confirm.click()
  await expect(dialog).toHaveCount(0)
  expect(sent).toEqual({ trade_in: 'KEEP' })
})

test('WHEN the vehicle was sold again THEN the action is blocked (EN)', async ({ page }, testInfo) => {
  await open(page, 'en', 375, { current: reversalStatus({ eligible: false, blockedCode: 'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD' }) })
  await expect(page.getByTestId('credit-note-vehicle-return-blocked')).toHaveText(enFinance.creditNotes.detail.vehicleReturn.blocked.VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD)
  await new RecordPagePOM(page).expectNotOffered(TAKE_BACK)
  const box = page.getByTestId('credit-note-vehicle-return-hint')
  await showMidScreen(page, box)
  await testInfo.attach('vehicle-return-blocked-resold-en-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN ACCOUNTING opens a fully credited sale THEN the hint names sales and no button shows', async ({ page }, testInfo) => {
  await open(page, 'de', 375, { current: reversalStatus() }, 'ACCOUNTING')
  const h = deFinance.creditNotes.detail.vehicleReturn
  await expect(page.getByTestId('credit-note-vehicle-return-readonly')).toHaveText(h.readOnly)
  await new RecordPagePOM(page).expectNotOffered(TAKE_BACK)
  const box = page.getByTestId('credit-note-vehicle-return-hint')
  await showMidScreen(page, box)
  await testInfo.attach('vehicle-return-readonly-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the reversal request fails THEN a translated error toast shows and the offer stays', async ({ page }, testInfo) => {
  await open(page, 'de', 375, { current: reversalStatus() })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/reverse`), (route) =>
    route.fulfill({ status: 409, json: { code: 'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD', message: 'x' } }),
  )
  const record = new RecordPagePOM(page)
  await record.run(TAKE_BACK)
  await page.getByRole('button', { name: deFinance.creditNotes.detail.vehicleReturn.confirm }).click()
  await expect(page.getByText('Das Fahrzeug gehört nicht mehr der Käuferin oder dem Käufer oder wurde weiterverkauft.').first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText('VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD')
  await testInfo.attach('vehicle-return-error-toast-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await record.expectOffered(TAKE_BACK)
})
