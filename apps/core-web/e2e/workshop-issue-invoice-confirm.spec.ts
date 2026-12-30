import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { checkoutTask } from './utils/checkout-abrechnung'
import { trackErrors } from './utils/track-errors'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { framedPdf } from './utils/preview-frame'
import { previewPdf } from './utils/preview-pdf'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const invoiceId = '70aa2593-fe13-493b-bb44-632d4fbf8b8b'
const orderId = 'wo-aut-2024'

/**
 * Errors of the checkout flow itself. The mocked page also loads unrelated side widgets (vehicle, tyre sets …)
 * that have no backend here; their answered-with-502 noise is not part of this flow and is filtered out.
 */
function flowErrors(page: Page) {
  const errors = trackErrors(page)
  return () => errors.filter((e) => !/^502: |Failed to load resource/.test(e))
}

interface DraftTotals {
  net: string
  tax: string
  gross: string
  draftNumber?: string
}
const defaultTotals: DraftTotals = { net: '100.00', tax: '20.00', gross: '120.00' }

interface CheckoutMockOptions {
  /** One billable task, so a task discount can be typed. */
  withTask?: boolean
  /** Reason of an invoicing block on the customer. */
  blockReason?: string
  /** Receives the body of each discount PATCH; the answer takes `discountDelayMs`. */
  discountRequests?: unknown[]
  discountDelayMs?: number
  /** The completed order has no invoice and no task yet. */
  emptyOrder?: boolean
  /** Lines of the draft. */
  items?: Array<Record<string, unknown> & { id: string }>
  /** Loaner of the order, shown by the order endpoint. */
  loanerBooking?: Record<string, unknown>
}

/** Like the server, the mock keeps the line discounts it was sent. */
function storeDiscounts(
  items: Array<{ id: string }>,
  body: { lineItems: Array<{ id: string; discountType: string | null; discountValue: number | null }> },
) {
  for (const update of body.lineItems) {
    Object.assign(items.find((item) => item.id === update.id) ?? {}, {
      line_discount_type: update.discountType,
      line_discount_value: update.discountValue,
    })
  }
}

async function mockOrderAndInvoice(
  page: Page,
  issueRequests: string[],
  totals: DraftTotals = defaultTotals,
  options: CheckoutMockOptions = {},
) {
  const order = {
    ...createMockWorkshopOrder({
      id: orderId,
      order_number: 'WO-2026-2024',
      status: 'COMPLETED',
      ...(options.withTask ? { tasks: [checkoutTask('T1', 'Batterie testen', 'DONE')] } : {}),
    }),
    ...(options.emptyOrder ? { tasks: [] } : { invoice: { id: invoiceId } }),
    loanerBooking: options.loanerBooking ?? null,
  }
  if (options.blockReason) {
    order.customer = { ...order.customer, block_level: 'INVOICING', block_reason: options.blockReason }
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
  )
  const draft = {
    id: invoiceId,
    status: 'DRAFT',
    invoice_number: null,
    draft_number: totals.draftNumber ?? 'RE-D-2024',
    items: options.items ?? (options.withTask
      ? [{ id: 'inv-item-T1', workshop_task_line_item_id: 'l-T1', description: 'Batterie testen', quantity: '1', unit_price: '50', tax_rate: '20', line_total: '50' }]
      : []),
    customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
    total_net: totals.net,
    total_tax: totals.tax,
    total_gross: totals.gross,
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${invoiceId}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/discounts`), async (route) => {
    options.discountRequests?.push(route.request().postDataJSON())
    storeDiscounts(draft.items, route.request().postDataJSON())
    if (options.discountDelayMs) await new Promise((resolve) => setTimeout(resolve, options.discountDelayMs))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/issue`), (route) => {
    issueRequests.push(route.request().method())
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...draft, status: 'ISSUED', invoice_number: 'RE-2026-0011' }),
    })
  })
}

/** After the issue the server answers with the issued invoice, its PDF and what is left to pay. */
async function mockIssuedOrder(page: Page, issueRequests: string[], pdfRequests: string[]) {
  const json = (path: string, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body()) }),
    )
  const invoice = () => ({
    id: invoiceId,
    status: issueRequests.length ? 'ISSUED' : 'DRAFT',
    invoice_number: issueRequests.length ? 'RE-2026-0011' : null,
    draft_number: 'RE-D-2024',
    items: [],
    customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
    total_net: defaultTotals.net,
    total_tax: defaultTotals.tax,
    total_gross: defaultTotals.gross,
  })
  await json(`/api/sales/invoices/${invoiceId}`, invoice)
  // The order's id makes the page load the order again, as with the real answer.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/issue`), (route) => {
    issueRequests.push(route.request().method())
    const body = JSON.stringify({ ...invoice(), workshop_order_id: orderId })
    return route.fulfill({ status: 200, contentType: 'application/json', body })
  })
  await json(`/api/workshop/orders/${orderId}`, () => ({
    ...createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-2024', status: issueRequests.length ? 'INVOICED' : 'COMPLETED' }),
    invoice: { id: invoiceId },
    loanerBooking: null,
  }))
  await json(`/api/invoices/${invoiceId}/deliveries`, () => ({ deliveries: [] }))
  await json(`/api/invoices/workshop-orders/${orderId}/checkout`, () => ({
    siteId: 'site-1',
    recipientName: 'Erika Muster',
    recipientEmail: null,
    gross: defaultTotals.gross,
    downPayments: '0.00',
    amountToPay: defaultTotals.gross,
    paymentWay: 'EXTERNAL_KASSE',
    registers: [],
    blockers: [],
    invoice: { id: invoiceId, status: invoice().status, number: invoice().invoice_number },
    createsDrafts: false,
    openDrafts: [],
  }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/preview`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/pdf', body: previewPdf([['ENTWURF', 'Rechnung']]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/pdf`), (route) => {
    pdfRequests.push(route.request().method())
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: previewPdf([['RE-2026-0011']]) })
  })
}

async function openIssueDialog(page: Page, language: 'de' | 'en', billingButton?: string) {
  if (language === 'en') {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
  }
  const copy = language === 'en' ? enWorkshop : deWorkshop
  await new AutoCorePage(page, copy.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
  await page.getByRole('button', { name: billingButton ?? copy.checkout.primaryAction, exact: true }).click()
  await page.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByRole('heading', { name: copy.checkoutSummary.issue })).toBeVisible()
  await expect(dialog.getByText(copy.issueConfirm.finalNote)).toBeVisible()
  return { dialog, copy }
}

test.describe('Rechnung ausstellen needs confirmation (AUT-2024)', () => {
  test('DE 375px: the dialog shows recipient and sends issue only after confirm', { tag: ['@golden-invoice', '@golden-workshop'] }, async ({ page }, testInfo) => {
    const issueRequests: string[] = []
    const errors = flowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOrderAndInvoice(page, issueRequests)
    const { dialog, copy } = await openIssueDialog(page, 'de')

    await expect(dialog.getByText('Erika Muster')).toBeVisible()
    // AUT-2423: totals come from the invoice, not from the order's lines behind the dialog.
    const summary = dialog.getByTestId('issue-confirm-summary')
    await expect(summary).toContainText(/€\s*100,00/)
    await expect(summary).toContainText(/€\s*20,00/)
    await expect(summary).toContainText(/€\s*120,00/)
    // AUT-2533: focus starts on the safe action "Abbrechen", not on the confirmation.
    await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused()
    expect(issueRequests).toEqual([])
    expect(await pageOverflow(page)).toBe(0)
    expect(await controlsShorterThan44(dialog), 'dialog controls under 44px').toEqual([])
    await testInfo.attach('aut-2024-issue-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
    await expect.poll(() => issueRequests).toEqual(['PATCH'])
    expect(errors()).toEqual([])
  })

  test('AUT-4065 DE 375px: preview in the dialog, issue, then print, mail and collect in the order', async ({ page }, testInfo) => {
    const issueRequests: string[] = []
    const pdfRequests: string[] = []
    const errors = flowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOrderAndInvoice(page, issueRequests)
    await mockIssuedOrder(page, issueRequests, pdfRequests)
    const { dialog, copy } = await openIssueDialog(page, 'de', deWorkshop.checkoutPay.invoiceOnly)

    const preview = dialog.getByRole('button', { name: copy.checkoutSummary.previewDraft, exact: true })
    expect(await controlsShorterThan44(dialog), 'dialog controls under 44px').toEqual([])
    await preview.click()
    const frame = page.getByTestId('invoice-preview-frame')
    expect(await framedPdf(frame)).toContain('ENTWURF')
    await page.keyboard.press('Escape')
    await expect(frame).toHaveCount(0)
    expect(issueRequests).toEqual([])

    await dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
    const actions = page.getByTestId('issued-invoice-actions')
    await expect(actions.getByRole('button')).toHaveText([deSales.invoices.detail.print, deSales.invoices.detail.mail])
    // The payment is the main button of the finished order.
    const mainAction = page.getByTestId('workshop-order-main-action')
    const collect = mainAction.getByRole('button', { name: deWorkshop.checkoutPay.collect, exact: true })
    await expect(collect).toBeVisible()
    expect(await pageOverflow(page)).toBe(0)
    expect(await controlsShorterThan44(actions), 'order actions under 44px').toEqual([])
    await testInfo.attach('aut-4065-issued-invoice-actions-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    // Checked before printing. The requests of the browser's own PDF viewer (preview frame) are not the app's.
    expect(errors().filter((error) => !/^requestfailed: (chrome|chrome-extension):/.test(error))).toEqual([])
    await actions.getByRole('button', { name: deSales.invoices.detail.print, exact: true }).click()
    const printFrame = page.locator('#print-pdf-frame')
    await expect(printFrame).toHaveAttribute('src', /^blob:/)
    expect(pdfRequests).toEqual(['GET'])
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${orderId}`))
  })

  test('AUT-3985 DE 375px: a loaner that is still out is asked about before invoicing', async ({ page }, testInfo) => {
    const issueRequests: string[] = []
    const errors = flowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const day = 24 * 60 * 60 * 1000
    await mockOrderAndInvoice(page, issueRequests, defaultTotals, {
      loanerBooking: {
        id: 'booking-aut3985',
        status: 'HANDED_OVER',
        plannedFrom: new Date(Date.now() - day).toISOString(),
        plannedTo: new Date(Date.now() + day).toISOString(),
        loanerVehicleId: 'loaner-1',
        displayName: 'Polo Ersatz',
        vehicleMake: 'VW',
        vehicleModel: 'Polo',
        vehiclePlate: 'W-ERS1',
      },
    })
    const { dialog } = await openIssueDialog(page, 'de')

    await expect(dialog.getByTestId('issue-confirm-loaner-out')).toHaveText(deWorkshop.issueConfirm.loanerOut)
    expect(await pageOverflow(page)).toBe(0)
    expect(issueRequests).toEqual([])
    expect(errors()).toEqual([])
    await testInfo.attach('issue-confirm-loaner-out-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2533 DE 1280px: focus starts on the safe action "Abbrechen"', async ({ page }, testInfo) => {
    const issueRequests: string[] = []
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockOrderAndInvoice(page, issueRequests)
    const { dialog } = await openIssueDialog(page, 'de')

    await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused()
    expect(issueRequests).toEqual([])
    await testInfo.attach('aut-2533-issue-confirm-focus-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('EN 375px: cancel closes the dialog and issues nothing', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    const issueRequests: string[] = []
    const errors = flowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOrderAndInvoice(page, issueRequests)
    const { dialog } = await openIssueDialog(page, 'en')
    const summary = dialog.getByTestId('issue-confirm-summary')
    await expect(summary).toContainText(/€\s*120,00/)
    await expect(summary).toContainText(/€\s*20,00/)
    await testInfo.attach('aut-2024-issue-confirm-en-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: enCommon.actions.cancel }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(issueRequests).toEqual([])
    expect(errors()).toEqual([])
  })

  // AUT-2461: a 422 CUSTOMER_IDENTITY_INCOMPLETE names the missing fields and links to the customer.
  async function failIssueOnce(page: Page, issueRequests: string[], status: number, body: Record<string, unknown>) {
    const draft = { id: invoiceId, status: 'ISSUED', invoice_number: 'RE-2026-0011' }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/issue`), (route) => {
      issueRequests.push(route.request().method())
      const failing = issueRequests.length === 1
      return route.fulfill({
        status: failing ? status : 200,
        contentType: 'application/json',
        body: JSON.stringify(failing ? body : draft),
      })
    })
  }
  const incompleteBody = {
    statusCode: 422,
    message: 'Customer identity is incomplete for invoice issuance.',
    error: 'Unprocessable Entity',
    code: 'CUSTOMER_IDENTITY_INCOMPLETE',
    missingFields: ['address_street', 'address_zip', 'address_city'],
  }

  for (const c of [
    { lang: 'de' as const, width: 375, fields: 'Straße, PLZ, Ort', link: 'Adresse ergänzen' },
    { lang: 'en' as const, width: 1280, fields: 'Street, ZIP, City', link: 'Add address' },
  ]) {
    test(`AUT-2461 ${c.lang.toUpperCase()} ${c.width}px: incomplete customer names the fields, links to the customer, reissue succeeds`, async ({ page }, testInfo) => {
      const issueRequests: string[] = []
      const errors = flowErrors(page)
      await page.setViewportSize({ width: c.width, height: c.width === 375 ? 812 : 800 })
      await mockOrderAndInvoice(page, issueRequests)
      await failIssueOnce(page, issueRequests, 422, incompleteBody)
      const { dialog, copy } = await openIssueDialog(page, c.lang)

      await dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
      const alert = dialog.getByTestId('issue-confirm-customer-incomplete')
      await expect(alert).toContainText(c.fields)
      // Anti-criterion: the localized names only, never the raw keys.
      await expect(alert).not.toContainText('address_')
      await expect(alert.getByRole('link', { name: c.link })).toHaveAttribute('href', '/customers/c1')
      expect(await pageOverflow(page)).toBe(0)
      if (c.width === 375) expect(await controlsShorterThan44(dialog), 'dialog controls under 44px').toEqual([])
      await testInfo.attach(`aut-2461-issue-customer-incomplete-${c.lang}-${c.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // The address was fixed on the customer: the same draft is issued again, no regeneration needed.
      await dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
      await expect.poll(() => issueRequests).toEqual(['PATCH', 'PATCH'])
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      expect(errors().filter((e) => !/422/.test(e))).toEqual([])
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-3468 DE ${width}px: a taken invoice number stays in the dialog with a link to the number series`, async ({ page }, testInfo) => {
      const issueRequests: string[] = []
      await page.setViewportSize({ width, height: 812 })
      await mockOrderAndInvoice(page, issueRequests)
      await failIssueOnce(page, issueRequests, 409, {
        statusCode: 409,
        code: 'INVOICE_NUMBER_ALREADY_USED',
        message: 'Invoice number RE-2026-0001 is already used. Free from 79.',
        takenNumber: 'RE-2026-0001',
        nextFreeNumber: '79',
        legalEntityId: 'le-1',
      })
      const { dialog, copy } = await openIssueDialog(page, 'de')

      await dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
      const alert = dialog.getByTestId('issue-confirm-number-taken')
      await expect(alert).toContainText('RE-2026-0001 ist schon vergeben. Frei ab 79.')
      await expect(alert.getByRole('link', { name: deCommon.invoiceNumber.openSettings })).toHaveAttribute(
        'href',
        '/settings/finance?legalEntityId=le-1',
      )
      expect(await pageOverflow(page)).toBe(0)
      if (width === 375) expect(await controlsShorterThan44(dialog), 'dialog controls under 44px').toEqual([])
      await testInfo.attach(`workshop-issue-number-taken-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2461 DE 375px: another issue error keeps the generic toast and shows no customer hint', async ({ page }, testInfo) => {
    const issueRequests: string[] = []
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOrderAndInvoice(page, issueRequests)
    await failIssueOnce(page, issueRequests, 409, { statusCode: 409, message: 'Draft is stale.', code: 'HTTP_CONFLICT' })
    const { dialog, copy } = await openIssueDialog(page, 'de')

    await dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
    await expect.poll(() => issueRequests).toEqual(['PATCH'])
    await expect(dialog.getByTestId('issue-confirm-customer-incomplete')).toHaveCount(0)
    await expect(page.getByText(copy.checkout.toast.invoiceIssueFailed)).toBeVisible()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await testInfo.attach('aut-2461-issue-other-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  // AUT-2423: totals are the issued invoice's total_net/tax/gross for split invoices and non-20 % VAT, at both widths.
  async function checkTotals(
    page: Page,
    c: { lang: 'de' | 'en'; width: number; totals: DraftTotals; expected: string[] },
  ) {
    const issueRequests: string[] = []
    const errors = flowErrors(page)
    await page.setViewportSize({ width: c.width, height: c.width === 375 ? 812 : 800 })
    await mockOrderAndInvoice(page, issueRequests, c.totals)
    const { dialog } = await openIssueDialog(page, c.lang)
    const summary = dialog.getByTestId('issue-confirm-summary')
    for (const amount of c.expected) await expect(summary).toContainText(new RegExp(`€\\s*${amount}`))
    expect(await pageOverflow(page)).toBe(0)
    expect(issueRequests).toEqual([])
    return errors
  }

  test('AUT-2423 DE 1280px: 10 % VAT, dialog totals equal the invoice', async ({ page }, testInfo) => {
    const errors = await checkTotals(page, { lang: 'de', width: 1280, totals: { net: '100.00', tax: '10.00', gross: '110.00' }, expected: ['100,00', '10,00', '110,00'] })
    await testInfo.attach('aut-2423-issue-confirm-vat10-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors()).toEqual([])
  })

  test('AUT-2423 EN 1280px: 20 % VAT, dialog totals equal the invoice', async ({ page }, testInfo) => {
    const errors = await checkTotals(page, { lang: 'en', width: 1280, totals: defaultTotals, expected: ['100,00', '20,00', '120,00'] })
    await testInfo.attach('aut-2423-issue-confirm-vat20-en-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors()).toEqual([])
  })

  test('AUT-2423 DE 375px: 0 % VAT, dialog totals equal the invoice', async ({ page }, testInfo) => {
    const errors = await checkTotals(page, { lang: 'de', width: 375, totals: { net: '100.00', tax: '0.00', gross: '100.00' }, expected: ['100,00', '0,00', '100,00'] })
    await testInfo.attach('aut-2423-issue-confirm-vat0-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors()).toEqual([])
  })

  test('AUT-2423 EN 375px: split invoice shows the partial invoice totals', async ({ page }, testInfo) => {
    const errors = await checkTotals(page, { lang: 'en', width: 375, totals: { net: '50.00', tax: '5.00', gross: '55.00', draftNumber: 'RE-D-2024-2' }, expected: ['50,00', '5,00', '55,00'] })
    await testInfo.attach('aut-2423-issue-confirm-split-en-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors()).toEqual([])
  })
})

test.describe('Rechnung ausstellen: erster Klick (AUT-2641)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN a discount is typed and Issue is clicked while the discount saves THEN the button stays enabled and the confirmation opens once (${width}px)`, async ({ page }, testInfo) => {
      const discountRequests: unknown[] = []
      await page.setViewportSize({ width, height: 900 })
      await mockOrderAndInvoice(page, [], defaultTotals, { withTask: true, discountRequests, discountDelayMs: 1500 })
      await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
      await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()
      await page.getByPlaceholder('0').first().fill('10')
      const issue = page.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true })

      await issue.click()
      await expect.poll(() => discountRequests.length).toBe(1) // the discount PATCH is running now
      // Checked at once, not auto-waited: a button that is only enabled after the save would hide the lost click.
      expect(await issue.isEnabled()).toBe(true)
      await expect(issue).not.toHaveAttribute('aria-busy', 'true', { timeout: 0 })
      await issue.click({ timeout: 500 }) // a second click joins the running save

      await expect(page.getByRole('alertdialog')).toBeVisible()
      expect(discountRequests).toHaveLength(1)
      await testInfo.attach(`workshop-issue-dialog-after-discount-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })
  }

  test('WHEN the issue is confirmed with a double click THEN one issue request is sent', async ({ page }, testInfo) => {
    const issueRequests: string[] = []
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockOrderAndInvoice(page, issueRequests)
    const { dialog, copy } = await openIssueDialog(page, 'de')

    await dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).dblclick()
    await expect(page.getByText('Rechnung ausgestellt (RE-2026-0011)')).toBeVisible()
    expect(issueRequests).toEqual(['PATCH'])
    await testInfo.attach('workshop-issue-double-click-issued-once-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })

  test('WHEN the customer is blocked THEN the issue link shows a toast with the reason', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockOrderAndInvoice(page, [], defaultTotals, { blockReason: 'Offene Mahnung' })
    // The issue link (Cmd+K / deep link) runs the same page action as the button.
    await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${orderId}?action=workOrder.issueInvoice`)

    await expect(page.getByText('Kunde gesperrt: Offene Mahnung')).toBeVisible()
    await testInfo.attach('workshop-issue-customer-blocked-toast-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })
})

test.describe('Rechnung über € 0,00 und Auftrag ohne Positionen (AUT-4066)', () => {
  test('WHEN the total is € 0,00 THEN the line is listed and issuing needs its own confirmation (375px)', async ({ page }, testInfo) => {
    const issueRequests: string[] = []
    const errors = flowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOrderAndInvoice(page, issueRequests, { net: '0.00', tax: '0.00', gross: '0.00' }, {
      items: [{ id: 'inv-item-free', description: 'Kulanzprüfung', quantity: '1', unit_price: '0.00', tax_rate: '20' }],
    })
    const { dialog, copy } = await openIssueDialog(page, 'de')
    const confirm = dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true })

    await expect(dialog.getByTestId('issue-confirm-unpriced-lines')).toContainText('Kulanzprüfung')
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByText(copy.issueConfirm.zeroTotalMissing)).toBeVisible()
    expect(await pageOverflow(page)).toBe(0)
    await testInfo.attach('aut-4066-zero-invoice-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByText(copy.issueConfirm.zeroTotal).click()
    await confirm.click()
    await expect.poll(() => issueRequests).toEqual(['PATCH'])
    expect(errors()).toEqual([])
  })

  test('WHEN a completed order has no line THEN the draft button is locked with its reason (375px)', async ({ page }, testInfo) => {
    const errors = flowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOrderAndInvoice(page, [], defaultTotals, { emptyOrder: true })
    await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
    await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()

    const create = page.getByRole('button', { name: deWorkshop.checkoutSummary.createDraft, exact: true })
    await expect(create).toBeDisabled()
    await expect(create).toHaveAccessibleDescription(deWorkshop.checkoutSummary.draftDisabledNoLines)
    await create.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-4066-empty-order-draft-locked-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors()).toEqual([])
  })
})
