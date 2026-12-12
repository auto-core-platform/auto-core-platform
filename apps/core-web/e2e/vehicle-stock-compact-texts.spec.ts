import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock'
import { expectNoPageScroll } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/** AUT-2265: stock detail and sale page carry no explanatory paragraphs (Kompakte Texte). */
const VEHICLE_ID = 'veh-compact-1'
const SALE_ID = 'sale-compact-1'

const stockVehicle = {
  id: VEHICLE_ID, year: 2021, make: 'Volvo', model: 'V60', vin: 'YV1ZZZ', plate: 'W-12345X', color: null,
  stock_status: 'IN_STOCK', inventory_role: 'USED', mileage: 42000, cost_basis: 20000,
  first_registration_date: '2021-03-01', reserved_for_customer_id: null, location_id: null, key_number: null,
  registration_certificate_no: null, ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
}

const sale = {
  id: SALE_ID, sale_number: 'VS-2026-0001', status: 'DRAFT', vehicle_id: VEHICLE_ID, customer_id: 'buyer-1',
  sale_price: 12000, contract_concluded_at: '2026-10-01T00:00:00.000Z', handed_over_at: '2026-10-08T00:00:00.000Z',
  buyer_is_consumer: true, gewaehrleistung_shortened_negotiated: false, gewaehrleistung_note: null,
  garantie_months: null, garantie_terms: null, trade_in_purchase: null,
  customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Pilot', last_name: 'Customer', email: null },
}

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function mockApi(page: Page) {
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) => json(route, { data: [], open_count: 0 }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => json(route, stockVehicle))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => json(route, {}))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    json(route, { data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 0, totalPages: 0 } }))
  await page.route(/\/api\/customers\/[^/?]+(\?.*)?$/, (route) =>
    json(route, { ...sale.customer, vehicles: [], workshop_orders: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
    json(route, { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => json(route, sale))
}

const attach = async (page: Page, testInfo: TestInfo, name: string) =>
  testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

for (const width of [375, 1280]) {
  test.describe(`Kompakte Texte vehicle stock (AUT-2265) ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN a vehicle stock detail is opened THEN no ZB I explanation paragraph is shown', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockApi(page)
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

      await expect(page.getByText('Zulassungsbescheinigung Teil I (ZB I)')).toBeVisible()
      await expect(page.getByText(/Fahrzeugschein\) ist die Zulassungsbescheinigung/)).toHaveCount(0)
      await expect(page.getByText(/Typgenehmigungsdokument/)).toHaveCount(0)
      if (width === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `stock-detail-no-zb1-paragraph-de-${width}`)
      expect(errors).toEqual([])
    })

    test('WHEN the vehicle sale page is opened THEN Inzahlungnahme and Gewährleistung show no explanatory paragraphs', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockApi(page)
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`)

      const tradeIn = page.getByRole('region', { name: deVehicleStock.sale.tradeIn.title })
      const warranty = page.getByRole('region', { name: deVehicleStock.sale.gewaehrleistung })
      await expect(tradeIn).toBeVisible()
      await expect(warranty).toBeVisible()
      await expect(tradeIn.locator('p').filter({ hasText: /angerechnet|Speichern Sie den Verkauf/ })).toHaveCount(0)
      await expect(warranty.getByText(/Ohne Dauer erscheint im Kaufvertrag/)).toHaveCount(0)
      await expect(warranty.getByText(/zusätzlich zur gesetzlichen Gewährleistung/)).toHaveCount(0)
      if (width === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `sale-no-explanations-de-${width}`)
      expect(errors).toEqual([])
    })
  })
}
