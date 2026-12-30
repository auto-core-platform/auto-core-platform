import { expect, test, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import { framedPdf } from './utils/preview-frame'
import { previewPdf } from './utils/preview-pdf'
import { openPalette } from './utils/palette'
import { createMockInvoiceDraft, createMockWorkshopOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { collectFlowErrors } from './helpers/flow-errors'
import { openInvoiceDraft } from './utils/invoice-draft'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2551: the invoice detail has a "Vorschau" that shows the customer document, for a draft and for an issued invoice. */
const INVOICE_ID = 'inv-preview-1'
const INTERNAL_MARKER = 'INTERNAL-ONLY-kulanz-4711'
const REMARK = 'Anmerkung-auf-der-Rechnung-815'

const baseInvoice = {
  id: INVOICE_ID,
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  workshop_order_id: 'wo-preview-1',
  customer_id: 'cust-preview-1',
  customer: { id: 'cust-preview-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [],
}
const draft = { ...baseInvoice, status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-2551' }
const issued = { ...baseInvoice, status: 'ISSUED', invoice_number: 'RE-2026-2551' }

/** Answers the preview request with a PDF showing the given lines, one inner array per page. */
const fulfillPdf = (pages: string[][]) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/pdf', body: previewPdf(pages) })

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function open(page: Page, locale: 'de' | 'en', invoice: typeof draft | typeof issued, role = 'ADMIN') {
  const problems = collectFlowErrors(page)
  await page.addInitScript(
    ([key, lang, r]) => {
      localStorage.setItem(key, lang)
      localStorage.setItem('e2e-active-role', r)
    },
    [UI_LANGUAGE_STORAGE_KEY, locale, role],
  )
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, invoice)
  await mockJson(page, '/api/workshop/orders/wo-preview-1', createMockWorkshopOrder({ id: 'wo-preview-1' }))
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, { invoiceId: INVOICE_ID, invoiceStatus: 'ISSUED', rksvMode: 'OFF', payment: null })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '120.00',
    creditNotes: [],
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  return problems
}

for (const width of [1280, 375] as const) {
  test(`WHEN a draft invoice is opened (${width}px) THEN "Vorschau" shows the watermarked customer document and no PDF download`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const previews: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/preview`), (route) => {
      previews.push(route.request().url())
      return fulfillPdf([['ENTWURF', 'Rechnung', REMARK], ['Seite 2']])(route)
    })
    const problems = await open(page, 'de', draft)

    const invoicePage = new RecordPagePOM(page)
    await invoicePage.expectNotOffered('invoice.downloadPdf')
    const button = await invoicePage.step('invoice.preview')
    await expect(button).toHaveText(deSales.invoices.detail.preview)
    if (width === 375) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
    }
    await button.click()

    const frame = page.getByTestId('invoice-preview-frame')
    await expect(frame).toBeVisible()
    const source = await framedPdf(frame)
    expect(source).toContain('ENTWURF')
    expect(source).toContain(REMARK)
    expect(source).not.toContain(INTERNAL_MARKER)
    const newTab = page.getByRole('button', { name: deCommon.pdfPreview.openInNewTab })
    await expect(newTab).toBeVisible()
    if (width === 375) {
      await expect.poll(async () => Math.round((await newTab.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    expect(previews).toHaveLength(1)
    expect(problems).toEqual([])
    await testInfo.attach(`invoice-preview-draft-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN an issued invoice is opened THEN "Vorschau" shows the issued document without watermark and the PDF download stays', async ({ page }, testInfo) => {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/preview`), fulfillPdf([['RE-2026-2551', REMARK]]))
  await open(page, 'de', issued)

  const invoicePage = new RecordPagePOM(page)
  await invoicePage.expectOffered('invoice.downloadPdf')
  await invoicePage.run('invoice.preview')
  const source = await framedPdf(page.getByTestId('invoice-preview-frame'))
  expect(source).toContain('RE-2026-2551')
  expect(source).not.toContain('ENTWURF')
  await testInfo.attach('invoice-preview-issued-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the language is EN THEN the action is "Preview"', async ({ page }, testInfo) => {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/preview`), fulfillPdf([['DRAFT', 'Invoice', REMARK]]))
  await open(page, 'en', draft)

  const button = await new RecordPagePOM(page).step('invoice.preview')
  await expect(button).toHaveText(enSales.invoices.detail.preview)
  expect(enSales.invoices.detail.preview).toBe('Preview')
  await button.click()
  await expect(page.getByRole('dialog').getByRole('heading', { name: enSales.invoices.detail.previewTitle })).toBeVisible()
  await expect(page.getByTestId('invoice-preview-frame')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open in new tab' })).toBeVisible()
  await testInfo.attach('invoice-preview-draft-en-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN Strg+K is opened on a draft THEN "Vorschau" is offered and opens the preview', async ({ page }, testInfo) => {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/preview`), fulfillPdf([['ENTWURF', 'Rechnung', REMARK]]))
  await open(page, 'de', draft)
  await new RecordPagePOM(page).expectOffered('invoice.preview')

  await openPalette(page)
  const option = page.getByRole('option', { name: new RegExp(`^${deSales.invoices.detail.preview}`) })
  await expect(option).toBeVisible()
  await testInfo.attach('invoice-preview-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await option.click()
  await expect(page.getByTestId('invoice-preview-frame')).toBeVisible()
  await testInfo.attach('invoice-preview-palette-opened-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

for (const way of ['button', 'palette'] as const) {
  test(`WHEN "In neuem Tab öffnen" is chosen via ${way} THEN the full PDF opens in a new tab`, async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/preview`), fulfillPdf([['ENTWURF', REMARK], ['Seite 2']]))
    // Headless Chromium downloads a PDF instead of showing it, so the test records what the new tab is sent to.
    await page.addInitScript(() => {
      const tab = { opener: null as unknown, location: { href: '' }, close: () => {} }
      window.open = () => Object.assign(window, { openedTab: tab }).openedTab as unknown as Window
    })
    await open(page, 'de', draft)
    await new RecordPagePOM(page).run('invoice.preview')
    await expect(page.getByTestId('invoice-preview-frame')).toBeVisible()
    if (way === 'palette') {
      await openPalette(page)
      await expect(page.getByRole('option', { name: new RegExp(`^${deCommon.pdfPreview.openInNewTab}`) })).toBeVisible()
      await testInfo.attach('invoice-preview-new-tab-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    }

    if (way === 'button') await page.getByRole('button', { name: deCommon.pdfPreview.openInNewTab }).click()
    else await page.getByRole('option', { name: new RegExp(`^${deCommon.pdfPreview.openInNewTab}`) }).click()
    const openedUrl = () => page.evaluate(() => (window as unknown as { openedTab?: { location: { href: string } } }).openedTab?.location.href)
    await expect.poll(openedUrl).toMatch(/^blob:/)
    await testInfo.attach(`invoice-preview-new-tab-${way}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN a price is changed in the draft editor and "Vorschau" is opened (375px) THEN the preview shows the new price', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const draft = createMockInvoiceDraft({ id: INVOICE_ID })
  let savedPrice = String(draft.items[0]!.unit_price)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    savedPrice = String((route.request().postDataJSON() as { items: { unitPrice: number }[] }).items[0]!.unitPrice)
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/preview`), (route) =>
    fulfillPdf([['ENTWURF', `Preis ${savedPrice}`]])(route),
  )
  const { copy, problems } = await openInvoiceDraft(page, 'de', draft)

  const price = page.locator('input[id$="-price"]').first()
  await price.fill('4711')
  const button = await new RecordPagePOM(page).step('invoice.preview')
  await expect(button).toHaveText(copy.invoices.detail.preview)
  await expect.poll(async () => Math.round((await button.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await button.click()

  const source = await framedPdf(page.getByTestId('invoice-preview-frame'))
  expect(source).toContain('Preis 4711')
  expect(source).toContain('ENTWURF')
  await expectNoPageScroll(page)
  expect(problems).toEqual([])
  await testInfo.attach('invoice-draft-preview-new-price-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the preview fails THEN the dialog shows an error instead of an empty frame', async ({ page }, testInfo) => {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/preview`), (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) }),
  )
  await open(page, 'de', draft)
  await new RecordPagePOM(page).run('invoice.preview')
  await expect(page.getByTestId('invoice-preview-error')).toBeVisible()
  await expect(page.getByTestId('invoice-preview-frame')).toHaveCount(0)
  await testInfo.attach('invoice-preview-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a role without invoice read (TECH) is on the invoice THEN there is no "Vorschau" and no preview request', async ({ page }, testInfo) => {
  const previews: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/preview`), (route) => {
    previews.push(route.request().url())
    return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
  })
  await open(page, 'de', draft, 'TECH')
  await page.waitForLoadState('networkidle')
  // The whole office is closed for a mechanic, so no invoice step can show.
  await expect(page.getByRole('heading', { name: 'Bürozugang eingeschränkt' })).toBeVisible()
  await expect(page.locator('[data-action-id="invoice.preview"]')).toHaveCount(0)
  expect(previews).toEqual([])
  await testInfo.attach('invoice-preview-tech-no-action-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
