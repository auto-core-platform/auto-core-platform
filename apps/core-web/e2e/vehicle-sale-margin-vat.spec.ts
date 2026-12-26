import { expect, test, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockNoEmployees } from './utils/mock-employees'
import { expectNoPageScroll } from './utils/phone-layout'
import { settledBoxes } from './utils/settled-boxes'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/** AUT-3568: the margin VAT deducts the purchase price only; old sales are listed as CSV. */
const SALE_ID = 'sale-1'
const VEHICLE_ID = 'vehicle-1'
const WIDTHS = [1280, 375]
const { sale: saleText, reports } = deVehicleStock

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockDraftSale(page: Page, figures: Record<string, unknown>) {
  await mockNoEmployees(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
    json(route, {
      id: VEHICLE_ID, year: 2020, make: 'Volkswagen', model: 'Golf', vin: null, plate: null, color: null,
      stock_status: 'IN_STOCK', inventory_role: 'USED', mileage: null, cost_basis: '12400.00',
      first_registration_date: '2020-01-02', reserved_for_customer_id: null, location_id: null, key_number: null,
      registration_certificate_no: null, ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => json(route, {}))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    json(route, { data: [], open_count: 0 }),
  )
  await page.route(/\/api\/customers\/[^/?]+(\?.*)?$/, (route) =>
    json(route, { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Kunde', email: null, vehicles: [], workshop_orders: [] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
    json(route, { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) =>
    json(route, {
      id: SALE_ID, sale_number: 'VS-2026-0001', status: 'DRAFT', vehicle_id: VEHICLE_ID, customer_id: 'buyer-1',
      sale_price: 16000, contract_concluded_at: '2026-10-01T00:00:00.000Z', handed_over_at: null, buyer_is_consumer: true,
      gewaehrleistung_shortened_negotiated: false, gewaehrleistung_note: null, garantie_months: null,
      garantie_terms: null, trade_in_purchase: null,
      customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Kunde', email: null },
      ...figures,
    }),
  )
}

for (const width of WIDTHS) {
  test.describe(`Vehicle sale margin VAT (AUT-3568) ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN a draft has costs THEN the preview taxes sale price minus purchase price', async ({ page }, testInfo) => {
      await mockDraftSale(page, {
        cost_basis_preview: '12400.00', purchase_price_preview: '10000.00', margin_vat_preview: '1000.00', purchase_price_missing: false,
      })
      await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

      await expect(page.getByTestId('sale-preview-purchase-price')).toContainText('10.000,00')
      await expect(page.getByText('12.400,00').first()).toBeVisible()
      await expect(page.getByTestId('sale-preview-margin-vat')).toContainText('1.000,00')
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await expectNoPageScroll(page)
      await testInfo.attach(`sale-margin-vat-preview-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('WHEN no purchase price is recorded THEN invoicing is disabled with its reason', async ({ page }, testInfo) => {
      await mockDraftSale(page, {
        cost_basis_preview: '2400.00', purchase_price_preview: null, margin_vat_preview: null, purchase_price_missing: true,
      })
      await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

      const finalize = page.getByRole('button', { name: saleText.finalizeInvoice })
      await expect(finalize).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(saleText.purchasePriceMissing)
      await expect(finalize).toHaveAccessibleDescription(saleText.purchasePriceMissing)
      await expectNoPageScroll(page)
      await testInfo.attach(`sale-purchase-price-missing-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}

const META = { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 }

async function mockReports(page: Page, corrections: (route: Route) => Promise<void>) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => json(route, []))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    json(route, { data: [], meta: META, summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin-vat-corrections'), corrections)
}

/** Waits until the toast is opaque and at rest, and checks that the phone navigation does not cover it. */
async function expectSettledToast(page: Page, text: string, width: number) {
  const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: text })
  await expect(toast).toHaveCSS('opacity', '1')
  const { box } = await settledBoxes(page, { box: toast })
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  if (width < 640) {
    const nav = await page.locator('nav[data-phone-nav]').boundingBox()
    expect(box.y + box.height).toBeLessThanOrEqual(nav!.y)
  }
}

for (const width of WIDTHS) {
  test.describe(`Margin VAT correction list (AUT-3568) ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })
    const button = (page: Page) => page.getByRole('button', { name: reports.vatCorrections })
    test.beforeEach(async ({ page }) => {
      // The toaster drops its entry transition with reduced motion.
      await page.emulateMedia({ reducedMotion: 'reduce' })
    })

    test('WHEN old sales are affected THEN the CSV lists old and new VAT', async ({ page }, testInfo) => {
      await mockReports(page, (route) =>
        json(route, {
          data: [{
            sale_id: SALE_ID, invoice_number: 'RE-2026-0079', invoice_date: '2026-11-02T10:00:00.000Z',
            sale_price: '16000.00', purchase_price: '10000.00', tax_old: '600.00', tax_new: '1000.00',
            difference: '400.00', exported: true,
          }],
        }),
      )
      await page.goto('/vehicle-stock/reports')
      expect((await button(page).boundingBox())!.height).toBeGreaterThanOrEqual(width < 640 ? 44 : 32)

      const [download] = await Promise.all([page.waitForEvent('download'), button(page).click()])
      const chunks: Buffer[] = []
      for await (const chunk of await download.createReadStream()) chunks.push(Buffer.from(chunk))
      const csv = Buffer.concat(chunks).toString('utf8')
      expect(download.suggestedFilename()).toBe(reports.csvVatFilename)
      for (const value of [reports.csvVat.taxOldEur, 'RE-2026-0079', '10000,00', '600,00', '1000,00', '400,00', reports.csvVat.yes]) {
        expect(csv).toContain(value)
      }
      await expectNoPageScroll(page)
      await testInfo.attach(`vat-corrections-download-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('WHEN no sale is affected THEN a message says so', async ({ page }, testInfo) => {
      await mockReports(page, (route) => json(route, { data: [] }))
      await page.goto('/vehicle-stock/reports')
      await button(page).click()
      await expectSettledToast(page, reports.vatCorrectionsEmpty, width)
      await testInfo.attach(`vat-corrections-empty-de-${width}`, {
        // Viewport only: a fixed toast is misplaced in a full-page capture.
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })

    test('WHEN loading the list fails THEN an error shows', async ({ page }, testInfo) => {
      await mockReports(page, (route) => json(route, { statusCode: 500 }, 500))
      await page.goto('/vehicle-stock/reports')
      await button(page).click()
      await expectSettledToast(page, reports.exportFailed, width)
      await testInfo.attach(`vat-corrections-error-de-${width}`, {
        // Viewport only: a fixed toast is misplaced in a full-page capture.
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })
  })
}
