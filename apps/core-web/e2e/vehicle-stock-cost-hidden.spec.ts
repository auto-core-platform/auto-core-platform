import { expect, test, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { mockNoEmployees } from './utils/mock-employees'
import { draftPurchase, mockPurchaseBase } from './utils/vehicle-purchase-mocks'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/**
 * AUT-1714: a SALES member (no vehicle_stock.cost.read) sees no purchase cost or margin: the API omits the fields
 * and the stock detail and the reports page show neither the figures nor the Rohertrag tab.
 */
const VEHICLE_ID = 'veh-cost-1'
const WIDTHS = [375, 1280]

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

// What the API answers for SALES: the same vehicle without cost_basis and ledger_entries.
const salesVehicle = {
  id: VEHICLE_ID, year: 2021, make: 'Volvo', model: 'V60', vin: 'YV1ZZZ', plate: 'W-12345X', color: null,
  stock_status: 'IN_STOCK', inventory_role: 'USED', mileage: 42000,
  stock_received_at: '2026-06-01T12:00:00.000Z', location: { id: 'loc-1', name: 'Vehicle Lot' },
  reserved_for_customer_id: null, location_id: 'loc-1', key_number: null, registration_certificate_no: null,
  sales: [], workshop_orders: [], purchases: [],
}

const META = { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 }
// Stock age rows for SALES: no cost_basis, no calculated_profit, no cost totals.
const salesAgeReport = {
  data: [{
    id: VEHICLE_ID, make: 'Volvo', model: 'V60', year: 2021, vin: 'YV1ZZZ', plate: 'W-12345X',
    inventory_role: 'USED', stock_status: 'IN_STOCK', days_in_stock: 120, missing_stock_in_date: false,
    stock_in_date: '2026-06-01T00:00:00.000Z', age_bucket: '91_180', asking_price: '26000.00',
    asking_price_source: 'LISTING', location: 'Vehicle Lot', site_id: null,
  }],
  meta: META,
  summary: {
    over_90_count: 1, bucket_counts: {},
    totals: { count: 1, average_days_in_stock: 120, over_90_count: 1, over_90_share_percent: 100 },
  },
}

async function asSales(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    json(route, {
      userId: 'user-sales', email: 'sales@example.com', tenantId: 'tenant-1', activeRole: 'SALES',
      activeSiteId: 'site-1', defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
      memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'SALES' }],
    }),
  )
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
}

for (const width of WIDTHS) {
  test.describe(`Vehicle stock cost hidden for SALES (AUT-1714) ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN SALES opens the stock detail THEN no cost basis, no margin and no ledger show', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await asSales(page)
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) => route.fulfill({ json: { data: [], suggested_bill_to: null } }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
        json(route, { data: [], open_count: 0 }),
      )
      await mockVehicleNovaStatus(page, VEHICLE_ID)
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => json(route, salesVehicle))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        json(route, { data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 0, totalPages: 0 } }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) =>
        json(route, { code: 'VEHICLE_STOCK_PURCHASE_REQUIRED', message: 'Stock purchase required' }, 400),
      )
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

      await expect(page.getByTestId('stock-figure-location')).toContainText('Vehicle Lot')
      await expect(page.getByTestId('stock-figure-cost')).toHaveCount(0)
      await expect(page.getByTestId('stock-figure-margin')).toHaveCount(0)
      await expect(page.getByTestId('ledger-total')).toHaveCount(0)
      await expect(page.getByText('Kostenbasis')).toHaveCount(0)
      if (width === 375) await expectNoPageScroll(page)
      await testInfo.attach(`stock-detail-cost-hidden-sales-de-${width}`, {
        body: await page.screenshot(), contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('WHEN SALES opens the reports THEN the age report has no cost values and the Rohertrag tab is gone without a margin request', async ({ page }, testInfo) => {
      // An aborted (superseded) report request is not an error; failed answers and console errors are.
      const tracked = trackErrors(page)
      const marginRequests: string[] = []
      await asSales(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) => json(route, salesAgeReport))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) => {
        marginRequests.push(route.request().url())
        return json(route, { code: 'HTTP_403', message: 'Forbidden' }, 403)
      })
      await page.goto('/vehicle-stock/reports?tab=margin')

      await expect(page.getByRole('tab', { name: 'Standzeit' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Rohertrag' })).toHaveCount(0)
      // AUT-3568: the margin VAT correction list needs the cost right too.
      await expect(page.getByRole('button', { name: deVehicleStock.reports.vatCorrections })).toHaveCount(0)
      await expect(page.getByText('Volvo V60 (2021)').first()).toBeVisible()
      // No cost or margin column, total or footer: neither dashes nor made-up zeros.
      for (const text of ['Kostenbasis', 'Rohertrag', 'Bestandswert', '€ 0,00']) {
        await expect(page.getByText(text)).toHaveCount(0)
      }
      expect(marginRequests).toEqual([])
      await testInfo.attach(`stock-reports-margin-hidden-sales-de-${width}`, {
        body: await page.screenshot(), contentType: 'image/png',
      })
      expect(tracked.filter((error) => !error.startsWith('requestfailed:'))).toEqual([])
    })

    test('WHEN SALES opens the sale page THEN price insight and tax preview show no cost basis, margin or margin VAT', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await asSales(page)
      await mockNoEmployees(page)
      await mockVehicleNovaStatus(page, VEHICLE_ID)
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
        json(route, { ...salesVehicle, first_registration_date: '2020-01-02' }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) => route.fulfill({ json: { data: [], suggested_bill_to: null } }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
        json(route, { data: [], open_count: 0 }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) =>
        json(route, { price_display: { price_gross_eur: 24990 } }),
      )
      await page.goto(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`)

      const priceField = page.getByLabel(deVehicleStock.sale.salePriceGross)
      await expect(priceField).toHaveValue('24.990,00')
      await priceField.fill('23990')
      await page.getByTestId('sale-price-insight').scrollIntoViewIfNeeded()
      await expect(page.getByTestId('sale-price-insight')).toContainText(deVehicleStock.sale.priceInsight.discount)
      await expect(page.getByTestId('sale-price-insight')).not.toContainText(deVehicleStock.sale.priceInsight.margin)
      await expect(page.getByText(deVehicleStock.sale.preview.costBasis)).toHaveCount(0)
      await expect(page.getByText(deVehicleStock.sale.preview.marginVat)).toHaveCount(0)
      await expect(page.getByText(deVehicleStock.sale.preview.purchasePrice)).toHaveCount(0)
      if (width === 375) await expectNoPageScroll(page)
      await testInfo.attach(`sale-page-cost-hidden-sales-de-${width}`, {
        body: await page.screenshot(), contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    for (const state of ['received', 'draft'] as const) {
      // AUT-3578: the API keeps the price of a draft for SALES and omits it once the purchase is booked.
      const then = state === 'draft' ? 'the price field keeps the recorded price' : 'there is no price field'
      test(`WHEN SALES opens a ${state} purchase THEN ${then}`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await asSales(page)
        await mockPurchaseBase(page)
        const purchase = {
          ...draftPurchase('purchase-cost-1', { vin: 'WVWZZZ1JZXW000001' }),
          ...(state === 'received' ? { status: 'RECEIVED', purchase_price: undefined } : {}),
        }
        await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/purchase-cost-1'), (route) =>
          json(route, purchase),
        )
        await page.goto('/vehicle-stock/purchases/purchase-cost-1')

        await expect(page.getByLabel(deVehicleStock.purchase.make)).toHaveValue('Fiat')
        const price = page.getByLabel(deVehicleStock.purchase.purchasePrice)
        if (state === 'draft') {
          await expect(price).toHaveValue('8.000,00')
          await price.scrollIntoViewIfNeeded()
        } else {
          await expect(price).toHaveCount(0)
          await expect(page.getByText(deVehicleStock.purchase.purchasePrice)).toHaveCount(0)
        }
        if (width === 375) await expectNoPageScroll(page)
        await testInfo.attach(`aut3578-purchase-${state}-sales-de-${width}`, {
          body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
        })
        expect(errors).toEqual([])
      })
    }
  })
}
