import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { heightOf } from './utils/height-of'

/** AUT-1778: the warranty-due list and the vehicle's warranty section link to the sale and its invoice. */
const LIST_API = '/api/vehicle-stock/gewaehrleistung-due'
const SALE = { id: 'sale-1778', sale_number: 'VS-2026-0001' }
const INVOICE = { id: 'inv-1778', invoice_number: 'RE-2026-0010', tax_mode: 'MARGIN' }

const dueRow = {
  id: SALE.id,
  sale_number: SALE.sale_number,
  vehicle_id: 'veh-1778',
  customer_id: 'cust-1778',
  vehicle: { id: 'veh-1778', make: 'Peugeot', model: '3008', year: 2020, plate: 'W-1778', vin: null },
  customer: { id: 'cust-1778', first_name: 'Andrea', last_name: 'Steiner', company_name: null },
  handed_over_at: '2025-12-26T00:00:00.000Z',
  gewaehrleistung_ends_on: '2026-12-26T00:00:00.000Z',
  presumption_ends_on: '2026-12-26T00:00:00.000Z',
  gewaehrleistung_rule_version: null,
}

const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-1778', year: 2020, make: 'Peugeot', model: '3008', plate: 'W-1778' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Andrea', last_name: 'Steiner' }),
  sales: [
    {
      ...SALE,
      status: 'INVOICED',
      vehicle_id: 'veh-1778',
      customer_id: 'cust-1778',
      sale_price: 18000,
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2026-12-26',
      presumption_ends_on: '2026-12-26',
      gewaehrleistung_status: 'EXPIRING_SOON',
      gewaehrleistung_shortened_negotiated: true,
      invoice: INVOICE,
    },
  ],
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function mockShell(page: Page) {
  await ensureDefaultScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
}

test.describe('Gewährleistung sale links (AUT-1778)', () => {
  for (const width of [1280, 375]) {
    test(`list shows the sale number as a real link at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockShell(page)
      await mockCursorList(page, { path: LIST_API, rows: [dueRow] })
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate('/vehicles/gewaehrleistung-due')

      const link = page.getByRole('link', { name: SALE.sale_number })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', `/vehicle-stock/sales/${SALE.id}`)
      await expect.poll(heightOf(link)).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`gewaehrleistung-due-sale-link-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('vehicle detail links sale and invoice and shows the agreed shortening', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockShell(page)
    await page.setViewportSize({ width: 375, height: 844 })
    await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
    await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
    await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
    await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
    await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
    await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [] })
    await mockJson(page, `/api/tyre-sets/by-vehicle/${vehicle.id}`, [])
    await mockJson(page, `/api/tyre-sets/by-customer/${vehicle.customer.id}`, [])
    await page.goto(`/vehicles/${vehicle.id}`)

    const section = page.getByRole('region', { name: deVehicles.gewaehrleistungSection.title })
    await expect(section.getByRole('link', { name: `Verkauf ${SALE.sale_number}` })).toHaveAttribute(
      'href',
      `/vehicle-stock/sales/${SALE.id}`,
    )
    await expect(section.getByRole('link', { name: `Rechnung ${INVOICE.invoice_number}` })).toHaveAttribute(
      'href',
      `/sales/invoices/${INVOICE.id}`,
    )
    await expect(section.getByText(deVehicles.gewaehrleistungFristen.shortened)).toBeVisible()
    expect(errors).toEqual([])
    await section.scrollIntoViewIfNeeded()
    await testInfo.attach('vehicle-gewaehrleistung-sale-links-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
  })
})
