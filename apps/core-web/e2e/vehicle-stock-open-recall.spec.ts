import { expect, test, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock'
import { createMockListResponse, createMockVehicleStockRow } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }
import { mockNoEmployees } from './utils/mock-employees';

/** AUT-1796: an open recall shows in the stock list, the stock detail and the sale, and the invoice confirmation warns. */
const VEHICLE_ID = 'veh-recall-1'
const SALE_ID = 'sale-recall-1'
const recall = {
  id: 'notice-recall',
  vehicle_id: VEHICLE_ID,
  type: 'RECALL',
  title: 'Rückruf Gurtstraffer Fahrerseite',
  body: 'Sicherheitsrelevant: Fahrzeug nicht ausliefern.',
  status: 'OPEN',
  due_date: null,
  due_mileage: null,
  external_ref: 'UIA-RC-77',
  source: 'MANUAL',
  resolved_at: null,
  workshop_order_id: null,
  workshop_order_number: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
}
const campaign = { ...recall, id: 'notice-campaign', type: 'CAMPAIGN', title: 'Software-Update Steuergerät', external_ref: 'UIA-KA-12' }
const stockVehicle = {
  id: VEHICLE_ID, year: 2022, make: 'Škoda', model: 'Octavia', vin: null, plate: null, color: null,
  stock_status: 'IN_STOCK', inventory_role: 'DEALER', mileage: 1000, cost_basis: 10000,
  first_registration_date: '2022-01-02', reserved_for_customer_id: null, location_id: null,
  key_number: null, registration_certificate_no: null, ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
}
const sale = {
  id: SALE_ID, sale_number: 'VS-2026-0009', status: 'DRAFT', vehicle_id: VEHICLE_ID, customer_id: 'buyer-1',
  sale_price: 12000, contract_concluded_at: '2026-12-10T00:00:00.000Z', handed_over_at: '2026-12-10T00:00:00.000Z', buyer_is_consumer: true,
  gewaehrleistung_shortened_negotiated: false, gewaehrleistung_note: null, garantie_months: null, garantie_terms: null,
  trade_in_purchase: null,
  customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Susi', last_name: 'Sorglos', email: null },
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockApi(page: Page, notices: unknown[]) {
  await mockNoEmployees(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) => route.fulfill({ json: { data: [], suggested_bill_to: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    json(route, { data: notices, open_count: notices.length }),
  )
  await mockVehicleNovaStatus(page, VEHICLE_ID)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => json(route, stockVehicle))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => json(route, createMockListResponse([])))
  // The trade-in section reads the buyer's vehicles from the customer detail.
  await page.route(/\/api\/customers\/[^/?]+(\?.*)?$/, (route) =>
    json(route, { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer', email: null, vehicles: [], workshop_orders: [] }),
  );
  // The sale's trade-in section looks up the buyer's vehicles (VIN search).
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => json(route, createMockListResponse([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => json(route, sale))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => json(route, {}))
}

async function shot(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Open recall on stock vehicles (AUT-1796)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN a stock vehicle has an open recall THEN the list shows the badge', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockApi(page, [recall])
    const rows = [
      { ...createMockVehicleStockRow({ id: VEHICLE_ID, make: 'Škoda', model: 'Octavia' }), open_notice_count: 1 },
      { ...createMockVehicleStockRow({ id: 'veh-clean', make: 'Audi', model: 'A4' }), open_notice_count: 0 },
    ]
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), (route) => json(route, createMockListResponse(rows)))
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock')

    await expect(page.getByTestId('stock-open-recall-badge')).toHaveCount(1)
    await expect(page.getByTestId('stock-open-recall-badge')).toHaveText(deVehicleStock.stockList.openNoticeBadge)
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'stock-list-open-recall-badge-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN the stock detail is opened THEN the recall banner shows', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockApi(page, [recall])
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)

    const banner = page.getByTestId('vehicle-notice-banner')
    await expect(banner).toContainText('UIA-RC-77')
    await expect(banner).toContainText(recall.title)
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'stock-detail-recall-banner-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN the stock vehicle has no open notice THEN the detail shows no banner', async ({ page }, testInfo) => {
    await mockApi(page, [])
    const noticesLoaded = page.waitForResponse((res) => res.url().includes(`/api/vehicles/${VEHICLE_ID}/notices`) && res.status() === 200)
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)
    await noticesLoaded

    await expect(page.getByRole('heading', { name: /Škoda Octavia/ })).toBeVisible()
    await expect(page.getByTestId('vehicle-notice-banner')).toHaveCount(0)
    await shot(page, testInfo, 'stock-detail-no-recall-de-375')
  })

  test('WHEN the notices cannot be loaded THEN the detail still renders without banner', async ({ page }, testInfo) => {
    await mockApi(page, [])
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) => json(route, { message: 'down' }, 500))
    // The query retries once, so the 500 arrives twice before the error state settles.
    const failures: unknown[] = []
    page.on('response', (res) => {
      if (res.url().includes(`/api/vehicles/${VEHICLE_ID}/notices`) && res.status() === 500) failures.push(res.url())
    })
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)

    await expect(page.getByRole('heading', { name: /Škoda Octavia/ })).toBeVisible()
    await expect.poll(() => failures.length).toBeGreaterThanOrEqual(2)
    await expect(page.getByTestId('vehicle-notice-banner')).toHaveCount(0)
    await shot(page, testInfo, 'stock-detail-notices-error-de-375')
  })

  test('WHEN the sale of a recalled vehicle is invoiced THEN the banner shows and the confirmation warns without blocking', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockApi(page, [recall, campaign])
    const finalizes: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/finalize`), (route) => {
      finalizes.push(route.request().method())
      return json(route, { ...sale, status: 'INVOICED', invoice: { id: 'invoice-1', invoice_number: 'RE-1' } })
    })
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`)

    await expect(page.getByTestId('vehicle-notice-banner')).toContainText('UIA-RC-77')
    await shot(page, testInfo, 'sale-recall-banner-de-375')

    await page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Warnung: Rückruf UIA-RC-77 „Rückruf Gurtstraffer Fahrerseite“ offen.')
    await expect(dialog).toContainText('Warnung: Kampagne UIA-KA-12 „Software-Update Steuergerät“ offen.')
    await shot(page, testInfo, 'sale-recall-confirm-de-375')

    const request = page.waitForRequest((req) => req.url().includes(`/api/vehicle-sales/${SALE_ID}/finalize`))
    await dialog.getByRole('button', { name: deVehicleStock.sale.confirm.confirmLabel }).click()
    await request
    expect(finalizes).toEqual(['POST'])
    expect(errors).toEqual([])
  })

  test('WHEN the sale vehicle has no open notice THEN the confirmation has no recall warning', async ({ page }, testInfo) => {
    await mockApi(page, [])
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`)

    await expect(page.getByTestId('vehicle-notice-banner')).toHaveCount(0)
    await page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice }).click()
    await expect(page.getByRole('alertdialog')).not.toContainText('offen.')
    await shot(page, testInfo, 'sale-no-recall-confirm-de-375')
  })
})
