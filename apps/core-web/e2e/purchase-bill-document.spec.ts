import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_FINANCE } from './helpers/de-finance'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll, pageOverflow } from './utils/phone-layout'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'

/** AUT-1538: original supplier document on an incoming bill (synthetic data). */
const BILL_ID = 'bill-document-1538'
const VENDOR_ID = 'vendor-document-1538'
const DOC = DE_FINANCE.purchaseBills.document
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

type Stored = { filename: string; contentType: string; body: Buffer; uploadedAt: string }

/** Stateful bill: a draft replaces its file, a posted bill takes one only while it has none (AUT-3266), else 409. */
async function mockBill(page: Page, options: { status?: 'DRAFT' | 'POSTED'; stored?: Stored; uploadStatus?: number } = {}) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  const state = { status: options.status ?? 'DRAFT', stored: options.stored ?? null as Stored | null, uploads: 0 }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const view = () => ({
    ...createMockPurchaseBill({ id: BILL_ID, vendor_invoice_number: 'RE-1538', vendor, status: state.status,
      total_amount: '12.00',
      lines: [
        {
          id: 'line-1',
          purchase_invoice_id: BILL_ID,
          purchase_order_item_id: null,
          description: 'Fracht',
          quantity: '1',
          unit_price: '10.00',
          tax_rate: '20',
          // line_total is gross (incl. 20 % VAT), like the API
          line_total: '12.00',
        },
      ],
    }),
    paid_amount: '0.00',
    open_amount: '0.00',
    payments: [],
    document: state.stored && {
      filename: state.stored.filename,
      contentType: state.stored.contentType,
      sizeBytes: state.stored.body.length,
      uploadedAt: state.stored.uploadedAt,
    },
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/document`), async (route) => {
    if (route.request().method() === 'POST') {
      state.uploads += 1
      if (options.uploadStatus) return route.fulfill(json({ message: 'x' }, options.uploadStatus))
      if (state.status !== 'DRAFT' && state.stored) {
        return route.fulfill(json({ code: 'PURCHASE_DOCUMENT_LOCKED', message: 'locked' }, 409))
      }
      const header = route.request().postDataBuffer()?.toString('latin1') ?? ''
      const isPng = header.includes('image/png')
      state.stored = {
        filename: isPng ? 'beleg.png' : 'beleg.pdf',
        contentType: isPng ? 'image/png' : 'application/pdf',
        body: isPng ? PNG_BYTES : PDF_BYTES,
        uploadedAt: new Date().toISOString(),
      }
      return route.fulfill(json({ filename: state.stored.filename, contentType: state.stored.contentType, sizeBytes: 1, uploadedAt: state.stored.uploadedAt }))
    }
    if (!state.stored) return route.fulfill(json({ message: 'none' }, 404))
    return route.fulfill({ status: 200, contentType: state.stored.contentType, body: state.stored.body })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`), (route) => {
    state.status = 'POSTED'
    return route.fulfill(json(view()))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => route.fulfill(json(view())))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill(json(vendor)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill(json(createMockListResponse([]))))
  return state
}

async function openBill(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await new AutoCorePage(page, 'Rechnung').navigate(`/purchase-bills/${BILL_ID}`)
}

async function shot(page: Page, testInfo: TestInfo, name: string, fullPage = false) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage }), contentType: 'image/png' })
}

/** Toasts are fixed-position and would cover the buttons in the screenshot. */
const toastsGone = (page: Page) => expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })

const panel = (page: Page) => page.getByRole('region', { name: DOC.title })

test.describe('Original supplier document on purchase bills (AUT-1538)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: draft accepts a PDF and shows the preview`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      const state = await mockBill(page)
      await openBill(page, width)

      await test.step('draft shows the upload control', async () => {
        await expect(panel(page).getByText(DOC.choose)).toBeVisible()
        if (width === 375) {
          const box = await panel(page).getByText(DOC.choose).boundingBox()
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
        }
      })

      await test.step('PDF upload shows the preview', async () => {
        await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'beleg.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })

        await expect(panel(page).locator('iframe')).toHaveAttribute('src', /^blob:/)
        await expect(panel(page).getByText('beleg.pdf')).toBeVisible()
        await expect(panel(page).getByText(DOC.replace)).toBeVisible()
        expect(state.uploads).toBe(1)
        // The success toast slides in from the right, so only the page width is checked here.
        if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
        await toastsGone(page)
        await panel(page).scrollIntoViewIfNeeded()
        await shot(page, testInfo, `document-draft-pdf-preview-de-${width}`)
        expect(errors.consoleErrors).toEqual([])
        expect(errors.failedResponses).toEqual([])
      })
    })
  }

  test('1280px DE: draft accepts an image via drag and drop and previews it', async ({ page }, testInfo) => {
    await mockBill(page)
    await openBill(page, 1280)
    const data = await page.evaluateHandle((base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], 'beleg.png', { type: 'image/png' }))
      return transfer
    }, PNG_BYTES.toString('base64'))

    await page.getByTestId('purchase-bill-document-dropzone').dispatchEvent('drop', { dataTransfer: data })

    const image = panel(page).getByRole('img', { name: DOC.previewAlt.replace('{{name}}', 'beleg.png') })
    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
    await toastsGone(page)
    await shot(page, testInfo, 'document-draft-image-drop-preview-de-1280')
  })

  test('1280px DE: posting freezes the document, detail opens and downloads it', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    const state = await mockBill(page)
    await openBill(page, 1280)
    await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'beleg.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })
    await expect(panel(page).locator('iframe')).toHaveAttribute('src', /^blob:/)

    await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).click()

    await expect(panel(page).getByRole('link', { name: DOC.open })).toHaveAttribute('href', /^blob:/)
    const download = panel(page).getByRole('link', { name: DOC.download })
    await expect(download).toHaveAttribute('download', 'beleg.pdf')
    await expect(panel(page).getByTestId('purchase-bill-document-dropzone')).toHaveCount(0)
    await expect(panel(page).getByText(DOC.replace)).toHaveCount(0)
    expect(state.uploads).toBe(1)
    await toastsGone(page)
    await shot(page, testInfo, 'document-posted-open-download-de-1280', true)
    expect(errors.consoleErrors).toEqual([])
    expect(errors.failedResponses).toEqual([])
  })

  test('375px DE: posted without a document, it can be added once; a second replace is refused (AUT-3266)', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page, { allowStatuses: [409] })
    const state = await mockBill(page)
    await openBill(page, 375)

    await test.step('the post dialog names the missing document and still posts', async () => {
      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByTestId('post-missing-document')).toHaveText(DOC.postWithout)
      await dialog.getByRole('button', { name: DE_FINANCE.actions.postBill }).click()
      await expect(panel(page).getByText(DOC.empty)).toBeVisible()
    })

    await test.step('the posted bill offers the upload once', async () => {
      await expect(panel(page).getByText(DOC.onceOnly)).toBeVisible()
      await toastsGone(page)
      await expect.poll(async () => Math.round((await panel(page).getByText(DOC.choose).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
    })

    await test.step('a document attached meanwhile cannot be replaced', async () => {
      // Another tab handed one in; this page still shows the upload.
      state.stored = { filename: 'erster.pdf', contentType: 'application/pdf', body: PDF_BYTES, uploadedAt: new Date().toISOString() }
      await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'zweiter.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })
      await expect(panel(page).getByRole('alert')).toBeVisible()
      expect(state.stored.filename).toBe('erster.pdf')
    })

    await test.step('after an upload the document is frozen', async () => {
      state.stored = null
      await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'beleg.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })
      await expect(panel(page).getByRole('link', { name: DOC.download })).toHaveAttribute('download', 'beleg.pdf')
      await expect(panel(page).getByTestId('purchase-bill-document-dropzone')).toHaveCount(0)
      expect(state.uploads).toBe(2)
      await toastsGone(page)
      await panel(page).scrollIntoViewIfNeeded()
      await shot(page, testInfo, 'document-added-after-posting-de-375')
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
    })
  })

  test('1280px DE: a failing upload shows an error and keeps the draft usable', async ({ page }, testInfo) => {
    await mockBill(page, { uploadStatus: 500 })
    await openBill(page, 1280)
    await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'beleg.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })
    await expect(panel(page).getByRole('alert')).toHaveText(DOC.toast.uploadFailed)
    await shot(page, testInfo, 'document-upload-failed-de-1280')
    await expect(panel(page).getByText(DOC.choose)).toBeVisible()
  })

  test('1280px DE: an unsupported file is refused before upload', async ({ page }, testInfo) => {
    const state = await mockBill(page)
    await openBill(page, 1280)
    await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'tabelle.xlsx', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('x') })
    await expect(panel(page).getByRole('alert')).toHaveText(DOC.toast.invalidTypeBill)
    expect(state.uploads).toBe(0)
    await shot(page, testInfo, 'document-invalid-type-de-1280')
  })

  test('375px DE: an oversized file is refused before upload and the card names the limit', async ({ page }, testInfo) => {
    const state = await mockBill(page)
    await openBill(page, 375)
    await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) })
    await expect(panel(page).getByRole('alert')).toHaveText(DOC.toast.tooLarge)
    expect(state.uploads).toBe(0)
    await toastsGone(page)
    await panel(page).scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'document-too-large-de-375')
  })

  const serverRefusals = [
    { status: 415, code: 'PURCHASE_DOCUMENT_TYPE_UNSUPPORTED', text: 'Nur PDF, JPG oder PNG.', slug: 'type-unsupported' },
    { status: 413, code: 'PURCHASE_DOCUMENT_TOO_LARGE', text: 'Datei ist größer als 10 MB.', slug: 'too-large' },
    { status: 409, code: 'PURCHASE_DOCUMENT_LOCKED', text: 'Beleg nur im Entwurf änderbar – gebuchte Rechnung ist gesperrt.', slug: 'locked' },
    { status: 400, code: 'PURCHASE_DOCUMENT_REQUIRED', text: 'Bitte eine Datei wählen.', slug: 'required' },
  ]
  for (const refusal of serverRefusals) {
    test(`1280px DE: API ${refusal.status} ${refusal.code} shows its reason on the card`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page, { allowStatuses: [refusal.status] })
      await mockBill(page)
      // Registered last, so it wins over the mock's POST handling.
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/document`), (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ status: refusal.status, contentType: 'application/json', body: JSON.stringify({ statusCode: refusal.status, code: refusal.code, message: 'x' }) })
          : route.fallback(),
      )
      await openBill(page, 1280)
      await page.getByTestId('purchase-bill-document-input').setInputFiles({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })
      await expect(panel(page).getByRole('alert')).toHaveText(refusal.text)
      await toastsGone(page)
      await testInfo.attach(`document-server-${refusal.slug}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
    })
  }
})

test.describe('Paper invoice photographed with a phone (AUT-3268)', () => {
  test.use({ hasTouch: true })

  test('375px DE: 2 JPG and 1 HEIC become one upload of 3 pages in the chosen order', async ({ page }, testInfo) => {
    await mockBill(page)
    const uploads: string[][] = []
    // Registered last, so it wins over the mock's POST handling.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/document`), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const body = route.request().postDataBuffer()?.toString('latin1') ?? ''
      uploads.push([...body.matchAll(new RegExp('name="file"; filename="([^"]+)"', 'g'))].map((match) => match[1]))
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ filename: 'seite-1.pdf', contentType: 'application/pdf', sizeBytes: 1, uploadedAt: new Date().toISOString() }),
      })
    })
    await openBill(page, 375)

    const camera = panel(page).getByText(DOC.takePhoto)
    await expect(camera).toBeVisible()
    await expect.poll(async () => Math.round((await camera.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    const chooser = page.waitForEvent('filechooser')
    await camera.click()
    await (await chooser).setFiles({ name: 'seite-1.jpg', mimeType: 'image/jpeg', buffer: PNG_BYTES })
    await page.getByTestId('purchase-bill-document-input').setInputFiles([
      { name: 'seite-2.jpg', mimeType: 'image/jpeg', buffer: PNG_BYTES },
      { name: 'seite-3.heic', mimeType: 'image/heic', buffer: Buffer.from('heic-3') },
    ])

    const moveUp = panel(page).getByRole('button', { name: DOC.pages.up.replace('{{number}}', '3') })
    await expect
      .poll(async () => {
        const box = await moveUp.boundingBox()
        return Math.round(Math.min(box?.width ?? 0, box?.height ?? 0))
      })
      .toBeGreaterThanOrEqual(44)
    await moveUp.click()
    await expect(panel(page).getByRole('listitem')).toContainText(['seite-1.jpg', 'seite-3.heic', 'seite-2.jpg'])
    await expectNoPageScroll(page)
    await panel(page).scrollIntoViewIfNeeded()
    await testInfo.attach('document-three-pages-reordered-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await panel(page).getByRole('button', { name: DOC.upload }).click()

    await expect(panel(page).getByRole('list')).toHaveCount(0)
    expect(uploads).toEqual([['seite-1.jpg', 'seite-3.heic', 'seite-2.jpg']])
  })
})

test.describe('Supplier e-invoice becomes a bill draft (AUT-4302)', () => {
  const TEXTS = DE_FINANCE.purchaseBills.eInvoice
  const RECEIPT_ID = 'receipt-4302'
  const OTHER_VENDOR = createMockVendor({ id: 'vendor-4302', name: 'Teile Beispiel Filiale' })
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })

  const receipt = {
    id: RECEIPT_ID,
    status: 'NEEDS_REVIEW',
    filename: 'rechnung-4302.xml',
    mediaType: 'application/xml',
    sizeBytes: 2048,
    receivedAt: '2026-12-01T08:00:00.000Z',
    legalEntityId: 'company-1',
    hasXml: true,
    hasContent: true,
    facts: { sellerName: 'Teile Beispiel GmbH', sellerVatId: 'ATU12345678', invoiceNumber: 'RE-4302', issueDate: '2026-12-01', grandTotal: '120.00', currency: 'EUR' },
    findings: [{ code: 'RECIPIENT_MISMATCH', severity: 'error' }],
    validations: [],
    purchaseInvoiceId: null as string | null,
    vendorSuggestion: 'SEVERAL',
    suggestedVendorId: null,
    sellerMismatch: null,
    bankMismatch: null,
    prepaidAmount: null,
    payableAmount: '120.00',
    existingBill: null,
    draftConfirmations: ['RECIPIENT_MISMATCH'],
    attachConfirmations: [],
  }

  const orderLine = (number: number) => ({
    purchaseOrderItemId: `poi-${number}`,
    purchaseOrderId: `po-${number}`,
    purchaseOrderNumber: `BO-430${number}`,
    siteName: null,
    catalogItemId: 'part-1',
    catalogItemName: 'Ölfilter',
    quantityReceived: 4,
    quantityInvoiced: 0,
    quantityPending: 4,
    quantityAwaited: 0,
    lastUnitCost: 25,
    priceEstimated: false,
    deliveryNoteNumbers: [],
    quantityBilledElsewhere: 0,
    deliveries: [],
    unit: 'pcs',
  })

  type SavedItem = { purchaseOrderItemId?: string; eInvoiceLineNo?: number; assignmentOpen?: boolean }

  /** Stateful server: the reviewed file becomes a draft whose only line fits two order lines. */
  async function mockEInvoice(page: Page) {
    const state = { draftBody: null as unknown, items: [] as SavedItem[] }
    const billView = () => {
      const [item] = state.items
      const order = item?.purchaseOrderItemId ? orderLine(Number(item.purchaseOrderItemId.slice(-1))) : null
      return {
        ...createMockPurchaseBill({
          id: BILL_ID,
          vendor_invoice_number: 'RE-4302',
          vendor,
          invoice_date: '2026-12-01',
          due_date: '2026-12-31',
          total_amount: '120.00',
          lines: [
            {
              id: 'line-4302',
              purchase_invoice_id: BILL_ID,
              purchase_order_item_id: order?.purchaseOrderItemId ?? null,
              purchase_order_item: order && {
                id: order.purchaseOrderItemId,
                unit_cost: '25.00',
                purchase_order: { id: order.purchaseOrderId, order_number: order.purchaseOrderNumber },
              },
              description: 'Ölfilter',
              quantity: '4',
              unit_price: '25.00',
              tax_rate: '20',
              tax_code: 'DOMESTIC',
              line_total: '120.00',
              e_invoice_line_no: 1,
              assignment_open: item?.assignmentOpen ?? true,
            },
          ],
        }),
        paid_amount: '0.00',
        open_amount: '120.00',
        payments: [],
        differences: [],
        document: null,
        legal_entity_id: 'company-1',
        supplier_e_invoice_receipt_id: RECEIPT_ID,
        e_invoice: { receipt_id: RECEIPT_ID, file_total: '120.00', difference: '0.00', difference_kind: 'NONE', prepaid_amount: null, payable_amount: '120.00', bank_mismatch: null },
      }
    }
    const get = (path: string, body: unknown) =>
      page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))

    await get('/api/me/sites', [{ id: 'e2e-site-id', code: 'MAIN', name: 'Wien', legalEntityId: 'company-1', legalEntityName: 'Werkstatt Beispiel GmbH' }])
    await get('/api/saved-views', [])
    await get('/api/inventory', createMockListResponse([]))
    await get('/api/vendors', createMockListResponse([vendor, OTHER_VENDOR]))
    await get(`/api/vendors/${VENDOR_ID}`, vendor)
    await get(`/api/vendors/${VENDOR_ID}/unbilled-receipts`, [orderLine(1), orderLine(2)])
    await mockPurchaseInvoiceSummary(page)
    await mockCursorList(page, { path: '/api/purchase-invoices', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
      if (route.request().method() === 'PATCH') state.items = (route.request().postDataJSON() as { items: SavedItem[] }).items
      return route.fulfill({ json: billView() })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/supplier-e-invoices'), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { items: [], nextCursor: null } })
      const isPdf = (route.request().postDataBuffer()?.toString('latin1') ?? '').includes('scan.pdf')
      const uploaded = isPdf ? { ...receipt, id: 'receipt-scan', status: 'NO_E_INVOICE' } : receipt
      return route.fulfill({ status: 201, json: { results: [{ filename: uploaded.filename, outcome: 'RECEIVED', receipt: uploaded }] } })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/supplier-e-invoices/${RECEIPT_ID}`), (route) =>
      route.fulfill({ json: { ...receipt, purchaseInvoiceId: state.draftBody ? BILL_ID : null } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/supplier-e-invoices/${RECEIPT_ID}/draft`), (route) => {
      state.draftBody = route.request().postDataJSON()
      return route.fulfill({ status: 201, json: { purchaseInvoiceId: BILL_ID } })
    })
    await get(`/api/supplier-e-invoices/${RECEIPT_ID}/comparison`, {
      lines: [
        { lineNo: 1, reason: 'SEVERAL', candidateItemIds: ['poi-1', 'poi-2'], fileQuantity: '4', fileUnitCode: 'H87', fileNetAmount: '100.00', deliveredQuantity: null, orderedUnitPrice: null, tax: null },
      ],
    })
    return state
  }

  test('375px DE: an uploaded e-invoice is checked, becomes a draft and its line gets an order', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    const state = await mockEInvoice(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')
    const dialog = page.getByRole('dialog')

    await test.step('every file gets its own result', async () => {
      await page.getByRole('button', { name: TEXTS.upload.action }).click()
      await dialog.getByTestId('e-invoice-upload-input').setInputFiles([
        { name: 'rechnung-4302.xml', mimeType: 'application/xml', buffer: Buffer.from('<Invoice/>') },
        { name: 'scan.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
      ])
      const rows = dialog.getByTestId('e-invoice-upload-row')
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(0)).toContainText(TEXTS.upload.outcome.review)
      await expect(rows.nth(1)).toContainText(TEXTS.upload.outcome.none)
      await expectNoPageScroll(page)
      await shot(page, testInfo, 'e-invoice-upload-de-375')
    })

    await test.step('the check asks for the supplier and the confirmation', async () => {
      await dialog.getByRole('link', { name: TEXTS.upload.openReview }).click()
      await expect(dialog.getByRole('heading', { name: TEXTS.review.title })).toBeVisible()
      const create = dialog.getByRole('button', { name: TEXTS.actions.createDraft })
      await expect(create).toBeDisabled()
      await expect(dialog.getByText(TEXTS.blocked.vendor)).toBeVisible()

      await dialog.getByRole('combobox', { name: DE_FINANCE.columns.vendor }).click()
      await page.getByRole('option', { name: 'Teile Beispiel GmbH' }).click()
      await expect(dialog.getByText(TEXTS.blocked.confirm)).toBeVisible()
      await shot(page, testInfo, 'e-invoice-review-de-375')

      await dialog.getByRole('checkbox', { name: TEXTS.confirm.RECIPIENT_MISMATCH }).click()
      await create.click()
      await expect(page).toHaveURL(new RegExp(`/purchase-bills/${BILL_ID}$`))
      expect(state.draftBody).toEqual({ vendorId: VENDOR_ID, confirm: ['RECIPIENT_MISMATCH'] })
    })

    await test.step('the open line blocks posting until an order line is chosen', async () => {
      const assignment = page.getByTestId('e-invoice-line-assignment')
      const select = assignment.getByRole('combobox')
      await expect(select).toHaveValue('')
      await expect(assignment.getByText(TEXTS.line.reason.SEVERAL)).toBeVisible()
      await expect(page.getByRole('button', { name: DE_FINANCE.actions.postBill })).toBeDisabled()
      await expect(page.getByTestId('purchase-bill-e-invoice')).toContainText('120,00')
      await toastsGone(page)
      await expectNoPageScroll(page)
      await assignment.scrollIntoViewIfNeeded()
      await shot(page, testInfo, 'e-invoice-draft-de-375')

      await select.selectOption('poi-2')
      await expect.poll(() => state.items[0]).toMatchObject({ purchaseOrderItemId: 'poi-2', eInvoiceLineNo: 1, assignmentOpen: false })
      await expect(page.getByRole('button', { name: DE_FINANCE.actions.postBill })).toBeEnabled()
    })
    expect(errors.consoleErrors).toEqual([])
    expect(errors.failedResponses).toEqual([])
  })
})
