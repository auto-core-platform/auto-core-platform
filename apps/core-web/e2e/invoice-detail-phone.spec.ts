import { expect, test, type Locator, type Page, type Route } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockCursorList, mockScopeContextHandshake } from './utils/cursor-list-mock'
import { collectFlowErrors } from './helpers/flow-errors'
import { controlsShorterThan44, expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout'

/** AUT-777: the invoice detail header keeps the number on one line and stacks its actions on a phone. */
const INVOICE_ID = 'inv-phone-1'

const issuedInvoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0008',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  workshop_order_id: 'wo-phone-1',
  customer_id: 'cust-phone-1',
  vehicle_id: 'veh-phone-1',
  vehicle: { id: 'veh-phone-1', make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345A' },
  customer: {
    id: 'cust-phone-1',
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    company_name: null,
    email: 'jane@example.com',
    phone: '+43 660 1234567',
  },
  items: [],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** Answers the shell requests the page makes next to the invoice calls, so error collection sees only the flow. */
async function mockShellEndpoints(page: Page) {
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
}

async function openInvoice(
  page: Page,
  settlementExtra: { outstanding?: string; payment?: Record<string, unknown> | null } = {},
  invoice: Record<string, unknown> = issuedInvoice,
) {
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, invoice)
  // AUT-1598: the origin order row reads the order number of the linked order.
  await mockJson(page, '/api/sales-orders/so-phone-1', { id: 'so-phone-1', order_number: 'SO-2026-0042', status: 'CONFIRMED', items: [] })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID,
    invoiceStatus: 'ISSUED',
    rksvMode: 'REQUIRED_EXTERNAL_KASSE',
    payment: null,
    ...settlementExtra,
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '120.00',
    creditNotes: [],
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0008' })).toBeVisible()
}

test.describe('Invoice detail header on a phone (AUT-777)', () => {
  for (const width of PHONE_WIDTHS) {
    test(`${width}px: number on one line, actions stacked inside the screen, German breadcrumb`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      await openInvoice(page)

      const title = page.getByRole('heading', { level: 1, name: 'RE-2026-0008' })
      const lineHeight = await title.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight))
      expect((await title.boundingBox())!.height).toBeLessThanOrEqual(lineHeight + 1)

      const record = page.getByRole('button', { name: 'Abrechnung erfassen' })
      const pdf = page.getByRole('button', { name: 'PDF herunterladen' })
      await expect(record).toBeVisible()
      for (const button of [record, pdf]) {
        const box = (await button.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
      }
      const recordBox = (await record.boundingBox())!
      const pdfBox = (await pdf.boundingBox())!
      expect(pdfBox.y).toBeGreaterThanOrEqual(recordBox.y + recordBox.height)

      await expectNoPageScroll(page)
      expect(await controlsShorterThan44(page.getByRole('main').locator('div.mb-8').first())).toEqual([])

      await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Rechnungen' })).toBeVisible()
      await expect(page).toHaveTitle('RE-2026-0008 - Rechnungen - Auto Core')
    })
  }

  test('desktop keeps title and actions on one row', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openInvoice(page)

    const title = (await page.getByRole('heading', { level: 1, name: 'RE-2026-0008' }).boundingBox())!
    const pdf = (await page.getByRole('button', { name: 'PDF herunterladen' }).boundingBox())!
    expect(Math.abs(title.y + title.height / 2 - (pdf.y + pdf.height / 2))).toBeLessThan(60)
    expect(pdf.x).toBeGreaterThan(title.x + title.width)
  })

  // AUT-659 scenario 5: the sales order detail (PageHeader migration) keeps the phone layout.
  test('WHEN the sales order detail opens at 375px THEN there is no horizontal scroll and targets are at least 44px', async ({ page }) => {
    await mockJson(page, '/api/sales-orders/so-phone-1', {
      id: 'so-phone-1',
      order_number: 'SO-2026-0042',
      status: 'DRAFT',
      createdAt: '2026-09-21T00:00:00.000Z',
      notes: null,
      customer: { ...issuedInvoice.customer, address_street: 'Main', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
      items: [],
    })
    await page.setViewportSize({ width: 375, height: 844 })
    await page.goto('/sales-orders/so-phone-1')
    await expect(page.getByRole('heading', { level: 1 })).toContainText('SO-2026-0042')

    for (const name of [deSales.orders.detail.backAria, deSales.orders.detail.createInvoice]) {
      const target = page.getByRole(name === deSales.orders.detail.backAria ? 'link' : 'button', { name }).first()
      const box = (await target.boundingBox())!
      expect(box.x + box.width, name).toBeLessThanOrEqual(375)
      expect(box.height, name).toBeGreaterThanOrEqual(44)
    }
    await expectNoPageScroll(page)
  })
})

// AUT-1600: counter sales (sales-order invoices) can be settled like workshop invoices.
test.describe('Invoice detail settlement for a sales-order invoice (AUT-1600)', () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`WHEN a finalized sales-order invoice without workshop order opens at ${viewport.width}px THEN the settle button is shown and fits`, async ({
      page,
    }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockShellEndpoints(page)
      await page.setViewportSize(viewport)
      await openInvoice(page, { outstanding: '120.00' }, {
        ...issuedInvoice,
        status: 'FINALIZED',
        workshop_order_id: null,
        sales_order_id: 'so-phone-1',
      })

      const record = page.getByRole('button', { name: deFinance.actions.recordSettlement })
      await expect(record).toBeVisible()
      const box = (await record.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
      if (viewport.width < 768) expect(box.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      expect(errors).toEqual([])

      await testInfo.attach(`aut-1600-sales-order-settlement-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`WHEN cash is recorded on a sales-order invoice at ${viewport.width}px THEN it shows Bezahlt, nothing outstanding, the list row is Bezahlt and there are no console or network errors`, async ({
      page,
    }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockShellEndpoints(page)
      await page.setViewportSize(viewport)
      const invoice = { ...issuedInvoice, status: 'FINALIZED', workshop_order_id: null, sales_order_id: 'so-phone-1' }
      const listRow = { ...invoice, paid_amount: '0.00', outstanding_amount: '120.00' }
      let settled = false
      const settledPayment = {
        id: 'pay-1', idempotencyKey: 'k', status: 'SETTLED', method: 'CASH', amount: '120.00', currency: 'EUR',
        externalReceiptNumber: null, externalReceiptDate: null, fiscalReceipts: [],
      }
      const json = (route: Route, body: unknown, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
        json(route, settled ? { ...invoice, status: 'PAID' } : invoice),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) => {
        if (route.request().method() === 'POST') {
          settled = true
          listRow.status = 'PAID'
          listRow.paid_amount = '120.00'
          listRow.outstanding_amount = '0.00'
          return json(route, { invoiceId: INVOICE_ID, invoiceStatus: 'PAID', rksvMode: 'REQUIRED_ACP_RKSV', outstanding: '0.00', payment: settledPayment }, 201)
        }
        return json(route, {
          invoiceId: INVOICE_ID,
          invoiceStatus: settled ? 'PAID' : 'FINALIZED',
          rksvMode: 'REQUIRED_ACP_RKSV',
          outstanding: settled ? '0.00' : '120.00',
          payment: settled ? settledPayment : null,
        })
      })
      await mockJson(page, '/api/sales-orders/so-phone-1', { id: 'so-phone-1', order_number: 'SO-2026-0042', status: 'CONFIRMED', items: [] })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
        originalInvoiceId: INVOICE_ID, coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '120.00', creditNotes: [],
      })
      await mockCursorList(page, { path: '/api/sales/invoices', rows: [listRow], unpaged: 'array' })

      await page.goto(`/sales/invoices/${INVOICE_ID}`)
      await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0008' })).toBeVisible()
      await page.getByRole('button', { name: deFinance.actions.recordSettlement }).click()

      await expect(page.getByText('Bezahlt', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('Zahlung Abgerechnet')).toBeVisible()
      await expect(page.getByText('Offen: € 120,00')).toHaveCount(0)
      await expect(page.getByRole('button', { name: deFinance.actions.recordSettlement })).toHaveCount(0)
      await testInfo.attach(`aut-1600-sales-order-paid-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Rechnungen' }).click()
      const row = page.getByText('RE-2026-0008').first()
      await expect(row).toBeVisible()
      await expect(page.getByText('Bezahlt', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('€ 0,00').first()).toBeVisible()
      await testInfo.attach(`aut-1600-sales-order-list-paid-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }
})

// AUT-1069: after a finalized partial credit note the settlement card shows what is still collectable.
test.describe('Invoice detail settlement outstanding amount (AUT-1069)', () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`WHEN a partial credit note leaves 100,00 outstanding on a 120,00 invoice at ${viewport.width}px THEN the card shows Offen: € 100,00 and the settle button fits`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport)
      await openInvoice(page, { outstanding: '100.00' })

      await expect(page.getByText('Offen: € 100,00')).toBeVisible()
      const record = page.getByRole('button', { name: deFinance.actions.recordSettlement })
      await expect(record).toBeVisible()
      const box = (await record.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
      if (viewport.width < 768) expect(box.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)

      await testInfo.attach(`settlement-outstanding-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN a full credit note leaves nothing outstanding THEN the settle button is gone and a short label is shown', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openInvoice(page, { outstanding: '0.00' })

    await expect(page.getByText(deFinance.settlement.nothingOutstanding)).toBeVisible()
    await expect(page.getByRole('button', { name: deFinance.actions.recordSettlement })).toHaveCount(0)
  })
})

test.describe('Invoice settlement full EUR payment (AUT-1091)', () => {
  test('WHEN invoice detail shows the settlement card for a full EUR payment THEN the amount is not a helper sentence under the title', async ({
    page,
  }, testInfo) => {
    const payment = {
      id: 'pay-1',
      idempotencyKey: 'idem-1',
      status: 'SETTLED',
      method: 'CASH',
      amount: '96.00',
      currency: 'EUR',
      externalReceiptNumber: '42',
      externalReceiptDate: '2026-09-21',
      fiscalReceipts: [
        {
          id: 'rcpt-1',
          providerReceiptId: 'prov-1',
          receiptType: 'NORMAL',
          state: 'PENDING',
          receiptNumber: null,
          timeSignature: null,
          cashRegisterSerialNumber: null,
          qrCodeData: null,
          signed: null,
          hints: null,
          providerRequestId: null,
        },
      ],
    }

    for (const viewport of [
      { name: '1280', width: 1280, height: 800 },
      { name: '375', width: 375, height: 812 },
    ]) {
      await page.setViewportSize(viewport)
      await openInvoice(page, { outstanding: '0.00', payment })

      const card = page.locator('.rounded-xl').filter({
        has: page.getByRole('heading', { name: deFinance.settlement.title }),
      })
      await expect(card).toBeVisible()
      await expect(card.getByText('Zahlung Abgerechnet')).toBeVisible()
      await expect(card.getByText(/96,00/)).toHaveCount(0)
      await expect(card.getByText(deFinance.settlement.nothingOutstanding)).toHaveCount(0)
      await expect(card.getByText(deFinance.settlement.externalKasseHint)).toBeVisible()
      await expect(card.getByText(deFinance.settlement.openReceiptHint)).toBeVisible()
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-1091-invoice-settlement-full-eur-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    }
  })
})

async function expectMatchingButtonTypography(
  record: Locator,
  creditNote: Locator,
  pdf: Locator,
) {
  for (const button of [record, creditNote, pdf]) {
    await expect(button).toBeVisible()
  }
  const styles = await Promise.all(
    [record, creditNote, pdf].map((button) =>
      button.evaluate((el) => {
        const cs = getComputedStyle(el)
        return { fontSize: cs.fontSize, fontWeight: cs.fontWeight }
      }),
    ),
  )
  expect(styles[0].fontSize).toBe(styles[1].fontSize)
  expect(styles[0].fontSize).toBe(styles[2].fontSize)
  expect(styles[0].fontWeight).toBe(styles[1].fontWeight)
  expect(styles[0].fontWeight).toBe(styles[2].fontWeight)
}

test.describe('Invoice detail settlement button typography (AUT-1032)', () => {
  test('WHEN an issued invoice detail is opened at 375px in DE THEN Abrechnung erfassen uses the same font size and weight as Gutschrift and PDF herunterladen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openInvoice(page)

    const record = page.getByRole('button', { name: deFinance.actions.recordSettlement })
    const creditNote = page.getByRole('button', { name: deSales.invoices.detail.creditNote })
    const pdf = page.getByRole('button', { name: deSales.invoices.detail.downloadPdf })

    await expectMatchingButtonTypography(record, creditNote, pdf)
    expect((await record.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  })

  test('WHEN an issued invoice detail is opened at 390px and desktop in DE THEN the same typography alignment holds', async ({
    page,
  }) => {
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(viewport)
      await openInvoice(page)

      const record = page.getByRole('button', { name: deFinance.actions.recordSettlement })
      const creditNote = page.getByRole('button', { name: deSales.invoices.detail.creditNote })
      const pdf = page.getByRole('button', { name: deSales.invoices.detail.downloadPdf })

      await expectMatchingButtonTypography(record, creditNote, pdf)
    }
  })

  test('WHEN the UI language is EN THEN the equivalent button matches its siblings and the label still fits', async ({
    page,
  }) => {
    await page.addInitScript((storageKey) => {
      window.localStorage.setItem(storageKey, 'en')
    }, UI_LANGUAGE_STORAGE_KEY)

    for (const viewport of [
      { width: 375, height: 812 },
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(viewport)
      await openInvoice(page)

      const record = page.getByRole('button', { name: enFinance.actions.recordSettlement })
      const creditNote = page.getByRole('button', { name: enSales.invoices.detail.creditNote })
      const pdf = page.getByRole('button', { name: enSales.invoices.detail.downloadPdf })

      await expectMatchingButtonTypography(record, creditNote, pdf)

      const box = (await record.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
      const fitsInsideButton = await record.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
      expect(fitsInsideButton).toBe(true)
    }
  })
})

test.describe('Invoice detail hard reload and 404 (AUT-1089)', () => {
  test('WHEN invoice detail is hard-reloaded for an existing invoice THEN it never flashes notFound before settling', async ({
    page,
  }, testInfo) => {
    let releaseInvoice!: () => void
    const invoiceGate = new Promise<void>((resolve) => {
      releaseInvoice = resolve
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), async (route) => {
      await invoiceGate
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(issuedInvoice) })
    })
    await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
      invoiceId: INVOICE_ID,
      invoiceStatus: 'ISSUED',
      rksvMode: 'REQUIRED_EXTERNAL_KASSE',
      payment: null,
    })
    await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
      originalInvoiceId: INVOICE_ID,
      coverageStatus: 'NONE',
      creditedGross: '0.00',
      remainingGross: '120.00',
      creditNotes: [],
    })

    await page.goto(`/sales/invoices/${INVOICE_ID}`)
    await expect(page.getByText(deSales.invoices.detail.notFound)).toHaveCount(0)

    releaseInvoice()
    await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0008' })).toBeVisible()
    await testInfo.attach('invoice-detail-hard-reload-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0008' })).toBeVisible()
    await testInfo.attach('invoice-detail-hard-reload-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN invoice detail is opened for an unknown id and API returns 404 THEN notFound is shown', async ({
    page,
  }, testInfo) => {
    const missingId = 'inv-missing-404'
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${missingId}`), (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not found' }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${missingId}/settlement`), (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not found' }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${missingId}/credit-notes`), (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not found' }) }),
    )

    await page.goto(`/sales/invoices/${missingId}`)
    await expect(page.getByText(deSales.invoices.detail.notFound)).toBeVisible()
    await testInfo.attach('invoice-detail-not-found-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByText(deSales.invoices.detail.notFound)).toBeVisible()
    await testInfo.attach('invoice-detail-not-found-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

// Centering (not minimal scroll) keeps the subjects clear of the sticky header and the fixed phone bottom nav.
async function scrollSubjectsIntoView(page: Page, subjects: Locator[]) {
  const boxes = await Promise.all(subjects.map((subject) => subject.boundingBox()))
  const top = Math.min(...boxes.map((box) => box!.y))
  const bottom = Math.max(...boxes.map((box) => box!.y + box!.height))
  const { height } = page.viewportSize()!
  await page.evaluate((delta) => window.scrollBy(0, delta), top - (height - (bottom - top)) / 2)
  for (const subject of subjects) {
    const box = (await subject.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(height)
  }
}

test.describe('Invoice detail paid and outstanding amounts (AUT-1099)', () => {
  test('WHEN an issued invoice has been paid 50 of 120 THEN detail shows Teilweise bezahlt, € 50,00 paid, and € 70,00 outstanding at desktop and 375px', async ({
    page,
  }, testInfo) => {
    const partialInvoice = {
      ...issuedInvoice,
      invoice_number: 'RE-2026-0003',
      paid_amount: '50.00',
      outstanding_amount: '70.00',
    }
    await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, partialInvoice)
    await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
      invoiceId: INVOICE_ID,
      invoiceStatus: 'ISSUED',
      rksvMode: 'REQUIRED_EXTERNAL_KASSE',
      payment: null,
      outstanding: '70.00',
    })
    await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
      originalInvoiceId: INVOICE_ID,
      coverageStatus: 'NONE',
      creditedGross: '0.00',
      remainingGross: '120.00',
      creditNotes: [],
    })

    const badge = page.getByText(deSales.invoices.paymentState.partiallyPaid)
    // The settlement card shows its own "Offen: € 70,00", so the amount is asserted on the totals row itself.
    const paidRow = page.getByText(deSales.invoices.detail.totals.paid, { exact: true }).locator('..')
    // "Offen" is also the status badge, so only the totals row with an amount counts.
    const outstandingRow = page
      .getByText(deSales.invoices.detail.totals.outstanding, { exact: true })
      .locator('..')
      .filter({ hasText: /€/ })
    const subjects = [badge, paidRow, outstandingRow]

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`/sales/invoices/${INVOICE_ID}`)
    await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0003' })).toBeVisible()
    await expect(badge).toBeVisible()
    await expect(paidRow).toContainText(/€\s*50,00/)
    await expect(outstandingRow).toContainText(/€\s*70,00/)
    await expectNoPageScroll(page)
    await scrollSubjectsIntoView(page, subjects)
    await testInfo.attach('aut-1099-invoice-detail-partial-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(badge).toBeVisible()
    await expect(paidRow).toContainText(/€\s*50,00/)
    await expect(outstandingRow).toContainText(/€\s*70,00/)
    await expectNoPageScroll(page)
    // On a phone the badge and the totals sit more than one screen apart, so the shot grows the viewport to
    // the whole page instead of cropping either of them out.
    const phonePageHeight = await page.evaluate(() => document.documentElement.scrollHeight)
    await page.setViewportSize({ width: 375, height: Math.ceil(phonePageHeight) })
    await scrollSubjectsIntoView(page, subjects)
    await testInfo.attach('aut-1099-invoice-detail-partial-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Invoice detail per-rate VAT breakdown and payment terms (AUT-1094)', () => {
  const multiRateInvoice = {
    ...issuedInvoice,
    total_net: '60.18',
    total_tax: '9.02',
    total_gross: '69.20',
    payment_terms: {
      days: 14,
      text: 'Zahlbar innerhalb von 14 Tagen ohne Abzug.',
    },
    tax_breakdown: [
      { rate: '10.00', net: '30.12', tax: '3.01', gross: '33.13' },
      { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
    ],
  }

  // Line items recompute to 3.01 / 6.01 under the AUT-1087 rule; the frozen pre-1087 snapshot says 3.00 / 6.00.
  const frozenPre1087Invoice = {
    ...issuedInvoice,
    total_net: '60.18',
    total_tax: '9.00',
    total_gross: '69.18',
    items: [
      { id: 'l1', description: 'Position 1', quantity: '1', unit_price: '10.02', tax_rate: '20.00' },
      { id: 'l2', description: 'Position 2', quantity: '1', unit_price: '10.02', tax_rate: '20.00' },
      { id: 'l3', description: 'Position 3', quantity: '1', unit_price: '10.02', tax_rate: '20.00' },
      { id: 'l4', description: 'Position 4', quantity: '1', unit_price: '10.04', tax_rate: '10.00' },
      { id: 'l5', description: 'Position 5', quantity: '1', unit_price: '10.04', tax_rate: '10.00' },
      { id: 'l6', description: 'Position 6', quantity: '1', unit_price: '10.04', tax_rate: '10.00' },
    ],
    tax_breakdown: [
      { rate: '10.00', net: '30.12', tax: '3.00', gross: '33.12' },
      { rate: '20.00', net: '30.06', tax: '6.00', gross: '36.06' },
    ],
  }

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`WHEN an issued multi-rate invoice with payment terms opens at ${viewport.width}px in DE THEN per-rate VAT and payment terms render without overflow`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport)
      await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, multiRateInvoice)
      await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
        invoiceId: INVOICE_ID,
        invoiceStatus: 'ISSUED',
        rksvMode: 'REQUIRED_EXTERNAL_KASSE',
        payment: null,
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
        originalInvoiceId: INVOICE_ID,
        coverageStatus: 'NONE',
        creditedGross: '0.00',
        remainingGross: '69.20',
        creditNotes: [],
      })

      await page.goto(`/sales/invoices/${INVOICE_ID}`)
      await expect(page.getByText(deSales.invoices.detail.paymentTerms)).toBeVisible()
      await expect(page.getByText('Zahlbar innerhalb von 14 Tagen ohne Abzug.')).toBeVisible()
      await expect(page.getByText(deSales.invoices.detail.totals.taxBreakdownTitle)).toBeVisible()
      await expect(page.getByText(/10 % USt \(Netto €\s*30,12\)/)).toBeVisible()
      await expect(page.getByText(/20 % USt \(Netto €\s*30,06\)/)).toBeVisible()
      await expectNoPageScroll(page)

      await scrollSubjectsIntoView(page, [
        page.getByText(deSales.invoices.detail.totals.taxBreakdownTitle).locator('..'),
        page.getByText('Zahlbar innerhalb von 14 Tagen ohne Abzug.'),
      ])
      await testInfo.attach(`invoice-detail-vat-terms-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN an issued multi-rate invoice with payment terms opens at ${viewport.width}px in EN THEN per-rate VAT and payment terms render in English`, async ({
      page,
    }, testInfo) => {
      await page.addInitScript((storageKey) => {
        window.localStorage.setItem(storageKey, 'en')
      }, UI_LANGUAGE_STORAGE_KEY)
      await page.setViewportSize(viewport)
      await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, {
        ...multiRateInvoice,
        payment_terms: { days: 14, text: 'Payable within 14 days.' },
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
        invoiceId: INVOICE_ID,
        invoiceStatus: 'ISSUED',
        rksvMode: 'REQUIRED_EXTERNAL_KASSE',
        payment: null,
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
        originalInvoiceId: INVOICE_ID,
        coverageStatus: 'NONE',
        creditedGross: '0.00',
        remainingGross: '69.20',
        creditNotes: [],
      })

      await page.goto(`/sales/invoices/${INVOICE_ID}`)
      await expect(page.getByText(enSales.invoices.detail.paymentTerms)).toBeVisible()
      await expect(page.getByText('Payable within 14 days.')).toBeVisible()
      await expect(page.getByText(enSales.invoices.detail.totals.taxBreakdownTitle)).toBeVisible()
      await expect(page.getByText(/10% VAT \(net €\s*30,12\)/)).toBeVisible()
      await expect(page.getByText(/20% VAT \(net €\s*30,06\)/)).toBeVisible()
      await expectNoPageScroll(page)

      await scrollSubjectsIntoView(page, [
        page.getByText(enSales.invoices.detail.totals.taxBreakdownTitle).locator('..'),
        page.getByText('Payable within 14 days.'),
      ])
      await testInfo.attach(`invoice-detail-vat-terms-en-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN a draft workshop invoice opens at ${viewport.width}px in DE THEN the per-rate VAT block is shown`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport)
      await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, {
        ...multiRateInvoice,
        status: 'DRAFT',
        invoice_number: null,
        draft_number: 'RE-D-1042',
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
        originalInvoiceId: INVOICE_ID,
        coverageStatus: 'NONE',
        creditedGross: '0.00',
        remainingGross: '69.20',
        creditNotes: [],
      })

      await page.goto(`/sales/invoices/${INVOICE_ID}`)
      await expect(page.getByText(deSales.invoices.detail.totals.taxBreakdownTitle)).toBeVisible()
      await expect(page.getByText(/€\s*3,01/)).toBeVisible()
      await expect(page.getByText(/€\s*6,01/)).toBeVisible()
      await expectNoPageScroll(page)

      await scrollSubjectsIntoView(page, [
        page.getByText(deSales.invoices.detail.totals.taxBreakdownTitle).locator('..'),
        page.getByText('Zahlbar innerhalb von 14 Tagen ohne Abzug.'),
      ])
      await testInfo.attach(`invoice-detail-draft-vat-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN an invoice issued before AUT-1087 opens at ${viewport.width}px in DE THEN the frozen VAT buckets are shown without recomputing from line items`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport)
      await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, frozenPre1087Invoice)
      await mockJson(page, '/api/workshop/orders/wo-phone-1', {
        id: 'wo-phone-1',
        order_number: 'WO-2026-0001',
        tasks: [],
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
        invoiceId: INVOICE_ID,
        invoiceStatus: 'ISSUED',
        rksvMode: 'REQUIRED_EXTERNAL_KASSE',
        payment: null,
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
        originalInvoiceId: INVOICE_ID,
        coverageStatus: 'NONE',
        creditedGross: '0.00',
        remainingGross: '69.18',
        creditNotes: [],
      })

      await page.goto(`/sales/invoices/${INVOICE_ID}`)
      await expect(page.getByText(/10 % USt \(Netto €\s*30,12\)/)).toBeVisible()
      await expect(page.getByText(/20 % USt \(Netto €\s*30,06\)/)).toBeVisible()
      await expect(page.getByText(/€\s*3,00/)).toBeVisible()
      await expect(page.getByText(/€\s*6,00/)).toBeVisible()
      await expect(page.getByText(/€\s*9,00/)).toBeVisible()
      await expect(page.getByText(/€\s*3,01/)).toHaveCount(0)
      await expect(page.getByText(/€\s*6,01/)).toHaveCount(0)
      await expectNoPageScroll(page)

      await scrollSubjectsIntoView(page, [
        page.getByText(deSales.invoices.detail.totals.taxBreakdownTitle).locator('..'),
      ])
      await testInfo.attach(`invoice-detail-frozen-vat-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

// AUT-1109: Positionen columns Rabatt, USt and Summe are reachable at 375/390 without page-level overflow, and stay visible at desktop.
test.describe('Invoice detail Positionen table overflow (AUT-1109)', () => {
  const lineItemInvoice = {
    ...issuedInvoice,
    items: [
      {
        id: 'item-1109-1',
        description: 'Bremsscheiben & Beläge vorne komplett',
        quantity: '2',
        unit_price: '80.00',
        line_discount_type: 'PERCENTAGE',
        line_discount_value: '10',
        tax_rate: 20,
      },
    ],
    total_net: '144.00',
    total_tax: '28.80',
    total_gross: '172.80',
  }

  for (const width of PHONE_WIDTHS) {
    test(`WHEN invoice detail is opened at ${width}px THEN Rabatt, USt and Summe are reachable via obvious inner scroll without page overflow`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, lineItemInvoice)
      await mockJson(page, '/api/workshop/orders/wo-phone-1', {
        id: 'wo-phone-1',
        order_number: 'WO-2026-0001',
        tasks: [],
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
        invoiceId: INVOICE_ID,
        invoiceStatus: 'ISSUED',
        rksvMode: 'REQUIRED_EXTERNAL_KASSE',
        payment: null,
      })
      await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
        originalInvoiceId: INVOICE_ID,
        coverageStatus: 'NONE',
        creditedGross: '0.00',
        remainingGross: '172.80',
        creditNotes: [],
      })

      await page.goto(`/sales/invoices/${INVOICE_ID}`)
      const region = page.getByRole('region', { name: deCommon.dataTable.scrollRegion })
      await expect(region).toBeVisible()
      await expect(region.getByText('Bremsscheiben & Beläge vorne komplett')).toBeVisible()
      await expectNoPageScroll(page)

      const fadeRight = page.getByTestId('table-scroll-fade-right')
      const fadeLeft = page.getByTestId('table-scroll-fade-left')
      await expect(fadeRight).toBeVisible()
      await expect(fadeLeft).toHaveCount(0)

      await region.scrollIntoViewIfNeeded()
      await region.evaluate((node) => node.scrollTo({ left: node.scrollWidth }))
      await expect(fadeLeft).toBeVisible()
      await expect(fadeRight).toHaveCount(0)

      for (const columnHeader of [
        deSales.invoices.detail.columns.discount,
        deSales.invoices.detail.columns.tax,
        deSales.invoices.detail.columns.total,
      ]) {
        await expect(region.getByRole('columnheader', { name: columnHeader })).toBeInViewport()
      }
      await expect(region.getByText(/10\s*%/)).toBeInViewport()
      await expect(region.getByText(/20\s*%/)).toBeInViewport()
      await expect(region.getByText(/€\s*144,00/).first()).toBeInViewport()
      await expectNoPageScroll(page)

      await testInfo.attach(`invoice-detail-positionen-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN invoice detail is viewed at desktop 1280px and 100% zoom THEN Positionen shows all amount columns without scroll cue or overflow', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, lineItemInvoice)
    await mockJson(page, '/api/workshop/orders/wo-phone-1', {
      id: 'wo-phone-1',
      order_number: 'WO-2026-0001',
      tasks: [],
    })
    await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
      invoiceId: INVOICE_ID,
      invoiceStatus: 'ISSUED',
      rksvMode: 'REQUIRED_EXTERNAL_KASSE',
      payment: null,
    })
    await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
      originalInvoiceId: INVOICE_ID,
      coverageStatus: 'NONE',
      creditedGross: '0.00',
      remainingGross: '172.80',
      creditNotes: [],
    })

    await page.goto(`/sales/invoices/${INVOICE_ID}`)
    const region = page.getByRole('region', { name: deCommon.dataTable.scrollRegion })
    await expect(region).toBeVisible()
    await expect(region.getByText('Bremsscheiben & Beläge vorne komplett')).toBeVisible()

    for (const columnHeader of [
      deSales.invoices.detail.columns.description,
      deSales.invoices.detail.columns.qty,
      deSales.invoices.detail.columns.remaining,
      deSales.invoices.detail.columns.unitPrice,
      deSales.invoices.detail.columns.discount,
      deSales.invoices.detail.columns.tax,
      deSales.invoices.detail.columns.total,
    ]) {
      await expect(region.getByRole('columnheader', { name: columnHeader })).toBeInViewport()
    }
    await expect(page.getByTestId('table-scroll-fade-right')).toHaveCount(0)
    await expect(page.getByTestId('table-scroll-fade-left')).toHaveCount(0)
    await expectNoPageScroll(page)

    await region.scrollIntoViewIfNeeded()
    await testInfo.attach('invoice-detail-positionen-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})


// AUT-1598: customer, origin order and vehicle on the invoice detail are links when the member may read them.
test.describe('Invoice detail linked records (AUT-1598)', () => {
  const linkNames = {
    customer: 'Jane Doe · +43 660 1234567',
    order: 'WO-2026-0006',
    vehicle: 'W-12345A · VW Golf',
  }

  async function mockWorkshopOrder(page: Page) {
    await mockJson(page, '/api/workshop/orders/wo-phone-1', createMockWorkshopOrder({ id: 'wo-phone-1', order_number: linkNames.order }))
    await mockJson(page, '/api/workshop/orders/wo-phone-1/estimates', [])
  }

  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`WHEN invoice RE-2026-0004 opens at ${viewport.width}px THEN customer, WO-2026-0006 and vehicle are links`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockShellEndpoints(page)
      await mockWorkshopOrder(page)
      await page.setViewportSize(viewport)
      await openInvoice(page)

      const links = Object.values(linkNames).map((name) => page.getByRole('link', { name }))
      await expect(links[0]).toHaveAttribute('href', '/customers/cust-phone-1')
      await expect(links[1]).toHaveAttribute('href', '/workshop/orders/wo-phone-1')
      await expect(links[2]).toHaveAttribute('href', '/vehicles/veh-phone-1')
      await links[2].scrollIntoViewIfNeeded()
      await expectNoPageScroll(page)
      if (viewport.width === 375) {
        for (const link of links) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
      expect(errors).toEqual([])
      await testInfo.attach(`invoice-detail-links-de-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN the order link is clicked THEN the workshop order detail opens with WO-2026-0006', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockShellEndpoints(page)
    await mockWorkshopOrder(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await openInvoice(page)
    // The invoice flow is clean; the workshop order page loads side resources this spec does not mock.
    expect(errors).toEqual([])
    await page.getByRole('link', { name: linkNames.order }).click()
    await expect(page).toHaveURL(/\/workshop\/orders\/wo-phone-1$/)
    await expect(page.getByRole('heading', { name: new RegExp(linkNames.order) }).first()).toBeVisible()
    await testInfo.attach('invoice-detail-order-link-opened-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the member has no read rights THEN customer and vehicle are plain text and the order row is hidden', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.addInitScript(() => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(['invoice.read'])))
    await mockShellEndpoints(page)
    await mockWorkshopOrder(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await openInvoice(page)

    await expect(page.getByText(linkNames.customer)).toBeVisible()
    await expect(page.getByText(linkNames.vehicle)).toBeVisible()
    await expect(page.getByRole('link', { name: linkNames.customer })).toHaveCount(0)
    await expect(page.getByRole('link', { name: linkNames.vehicle })).toHaveCount(0)
    const infoCard = page.getByText(linkNames.customer).locator('../..')
    await expect(infoCard.getByText(deSales.invoices.detail.workshopOrder, { exact: true })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('invoice-detail-links-no-access-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN a sales-order invoice opens THEN the SO number is a link to the sales order', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockShellEndpoints(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await openInvoice(page, {}, { ...issuedInvoice, workshop_order_id: null, sales_order_id: 'so-phone-1' })
    await expect(page.getByRole('link', { name: 'SO-2026-0042' })).toHaveAttribute('href', '/sales-orders/so-phone-1')
    expect(errors).toEqual([])
    await testInfo.attach('invoice-detail-sales-order-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Invoice PDF toast language (AUT-1604)', () => {
  test('WHEN the PDF download starts in DE THEN the loading toast is German, the download succeeds and there are no console or network errors', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockShellEndpoints(page)
    const errors = collectFlowErrors(page)
    let releasePost: () => void = () => {}
    const postHeld = new Promise<void>((resolve) => {
      releasePost = resolve
    })
    // POST starts generation (held so the loading toast stays visible), GET then serves the finished PDF.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/pdf`), async (route) => {
      if (route.request().method() === 'POST') {
        await postHeld
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ mode: 'cached' }) })
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF\n' })
    })
    // The invoice detail page loads its workshop order next to the invoice; unmocked it would answer 502.
    await mockJson(page, '/api/workshop/orders/wo-phone-1', {
      id: 'wo-phone-1',
      order_number: 'WO-2026-0001',
      tasks: [],
    })
    await openInvoice(page)

    await page.getByRole('button', { name: deSales.invoices.detail.downloadPdf }).click()

    const loadingToast = page.locator('[data-sonner-toast]').filter({ hasText: deCommon.pdf.preparing })
    await expect(loadingToast).toBeVisible()
    await expect(loadingToast).toHaveAttribute('data-mounted', 'true')
    // Sonner fades the toast in; the screenshot is only readable once it is fully opaque.
    await expect(loadingToast).toHaveCSS('opacity', '1')
    await expect(page.getByText('Preparing PDF')).toHaveCount(0)
    await testInfo.attach('aut-1604-pdf-preparing-toast-de-375', {
      body: await loadingToast.screenshot(),
      contentType: 'image/png',
    })

    releasePost()
    await expect(
      page.locator('[data-sonner-toast]').filter({ hasText: deSales.invoices.detail.pdfSuccess }),
    ).toBeVisible()
    expect(errors).toEqual([])
  })
})

// AUT-1709: margin-scheme invoices show no VAT rate on their lines.
test.describe('Invoice detail margin scheme lines (AUT-1709)', () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`WHEN a margin-scheme invoice opens at ${viewport.width}px THEN the line shows no VAT rate and the legal note stays`, async ({
      page,
    }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockShellEndpoints(page)
      await page.setViewportSize(viewport)
      await openInvoice(page, {}, {
        ...issuedInvoice,
        tax_mode: 'MARGIN_SCHEME',
        workshop_order_id: null,
        total_net: '24990.00',
        total_tax: '0.00',
        total_gross: '24990.00',
        margin_scheme_legal_note: 'Differenzbesteuerung gemäß § 24 UStG 1994',
        items: [
          {
            id: 'item-volvo',
            description: '2021 Volvo V60',
            quantity: '1',
            unit_price: '24990.00',
            tax_rate: 20,
          },
        ],
      })

      const table = page.getByRole('table')
      await expect(table.getByText('2021 Volvo V60')).toBeVisible()
      await expect(table.getByText('20%')).toHaveCount(0)
      await expect(table.getByRole('columnheader', { name: 'USt.' })).toHaveCount(0)
      await expect(page.getByText('Differenzbesteuerung gemäß § 24 UStG 1994')).toBeVisible()
      expect(errors).toEqual([])

      await testInfo.attach(`aut-1709-margin-scheme-line-no-vat-de-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }
})

/** AUT-1587: the detail highlights a passed due date of an open invoice. */
test.describe('Invoice detail overdue (AUT-1587)', () => {
  const overdueInvoice = {
    ...issuedInvoice,
    due_date: new Date(Date.now() - 14 * 86_400_000).toISOString(),
    outstanding_amount: '120.00',
    paid_amount: '0.00',
  }

  test('WHEN an open invoice is past its due date THEN the detail shows "Überfällig · 14 Tage" next to the due date (1280px)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockShellEndpoints(page)
    await mockJson(page, '/api/workshop/orders/wo-phone-1', { id: 'wo-phone-1', order_number: 'WO-2026-0001', tasks: [] })
    await page.setViewportSize({ width: 1280, height: 800 })
    await openInvoice(page, { outstanding: '120.00' }, overdueInvoice)

    const badge = page.getByText('Überfällig · 14 Tage')
    await badge.scrollIntoViewIfNeeded()
    await expect(badge).toBeInViewport({ ratio: 1 })
    await testInfo.attach('aut-1587-invoice-detail-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the invoice is not past its due date THEN the detail shows no overdue badge', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockShellEndpoints(page)
    await mockJson(page, '/api/workshop/orders/wo-phone-1', { id: 'wo-phone-1', order_number: 'WO-2026-0001', tasks: [] })
    await page.setViewportSize({ width: 1280, height: 800 })
    await openInvoice(page, { outstanding: '120.00' }, { ...overdueInvoice, due_date: new Date(Date.now() + 5 * 86_400_000).toISOString() })

    await expect(page.getByText('Rechnungsdaten')).toBeVisible()
    await expect(page.getByText(/Überfällig/)).toHaveCount(0)
    // The screenshot must show the due-date value, not only its label: the row below it ("Leistungsdatum") has to be fully on screen.
    const rowBelowDueDate = page.getByText(deSales.invoices.detail.supplyDate, { exact: true })
    await rowBelowDueDate.scrollIntoViewIfNeeded()
    await expect(rowBelowDueDate).toBeInViewport({ ratio: 1 })
    await expect(page.getByText(deSales.invoices.detail.dueDate, { exact: true })).toBeInViewport({ ratio: 1 })
    await testInfo.attach('aut-1587-invoice-detail-not-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
