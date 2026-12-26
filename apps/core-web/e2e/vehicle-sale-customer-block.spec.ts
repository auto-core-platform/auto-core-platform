import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/** AUT-3573: a blocked customer is flagged in the sale and in the reservation, and gets no vehicle invoice. */
const VEHICLE_ID = 'veh-block-1'
const SALE_ID = 'sale-block-1'
const t = deVehicleStock.sale
const REASONS = { NONE: null, INVOICING: 'Offene Posten', ALL: 'Mehrfach gemahnt' }
const notice = (level: 'INVOICING' | 'ALL') => t.buyerBlockedReason.replace('{{reason}}', REASONS[level])

const customer = createMockCustomer({ id: 'cust-susi', first_name: 'Susi', last_name: 'Sorglos' })

const vehicle = {
  id: VEHICLE_ID, year: 2022, make: 'Volvo', model: 'V60', vin: null, plate: null, color: null,
  stock_status: 'IN_STOCK', inventory_role: 'USED', mileage: 1000, cost_basis: 10000,
  first_registration_date: '2022-01-02', reserved_for_customer_id: null, reserved_for_customer: null,
  reserved_until: null, reservation_note: null, reservation_deposit: null, reserved_by: null, reservation_history: [],
  location_id: null, key_number: null, registration_certificate_no: null,
  ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
}

const sale = {
  id: SALE_ID, sale_number: 'VS-1', status: 'DRAFT', vehicle_id: VEHICLE_ID, customer_id: customer.id, contract_concluded_at: '2026-10-01T00:00:00.000Z',
  sale_price: '12000.00', buyer_is_consumer: true, cost_basis_preview: '10000.00', vehicle,
  customer: { id: customer.id, type: 'PRIVATE', first_name: 'Susi', last_name: 'Sorglos', email: null },
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mock(page: Page, blockLevel: 'NONE' | 'INVOICING' | 'ALL') {
  const bodies: Array<[string | RegExp, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    ['/api/employees', createMockListResponse([])],
    [`/api/vehicle-stock/${VEHICLE_ID}`, vehicle],
    [`/api/vehicles/${VEHICLE_ID}/notices`, { data: [], open_count: 0 }],
    [`/api/vehicle-sales/${SALE_ID}`, sale],
    ['/api/customers', createMockListResponse([customer])],
    [`/api/customers/${customer.id}`, { ...customer, block_level: blockLevel, block_reason: REASONS[blockLevel] }],
  ]
  for (const [path, body] of bodies) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, body))
  }
}

const open = (page: Page, path: string) => new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(path)

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const viewport of [{ name: '1280', width: 1280 }, { name: '375', width: 375 }]) {
  test.describe(`Blocked customer in the vehicle sale (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: 844 } })

    for (const level of ['INVOICING', 'ALL'] as const) {
      test(`WHEN the buyer is blocked with ${level} THEN the reason shows and invoicing is disabled`, async ({ page }, testInfo) => {
        await mock(page, level)
        await open(page, `/vehicle-stock/sales/${SALE_ID}`)

        await expect(page.getByText(notice(level))).toBeVisible()
        await expect(page.getByRole('button', { name: t.finalizeInvoice })).toBeDisabled()
        await expect(page.getByText(t.buyerBlockedFinalize)).toBeVisible()
        await expectNoPageScroll(page)
        await shot(page, testInfo, `vehicle-sale-blocked-${level.toLowerCase()}-de-${viewport.name}`)
      })
    }

    test('WHEN a blocked customer is picked for a reservation THEN the dialog names the reason', async ({ page }, testInfo) => {
      await mock(page, 'ALL')
      await open(page, `/vehicle-stock/${VEHICLE_ID}`)
      await page.getByRole('button', { name: deVehicleStock.reservation.reserve }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox').click()
      await page.getByRole('option', { name: /Susi Sorglos/ }).click()

      await expect(dialog.getByText(notice('ALL'))).toBeVisible()
      await shot(page, testInfo, `vehicle-reservation-blocked-de-${viewport.name}`)
    })
  })
}

test('WHEN the buyer is not blocked THEN invoicing stays enabled without a notice', async ({ page }, testInfo) => {
  await mock(page, 'NONE')
  await open(page, `/vehicle-stock/sales/${SALE_ID}`)

  await expect(page.getByRole('button', { name: t.finalizeInvoice })).toBeEnabled()
  await expect(page.getByTestId('buyer-blocked')).toHaveCount(0)
  await shot(page, testInfo, 'vehicle-sale-not-blocked-de-1280')
})

test('WHEN the server refuses the invoice for a block set meanwhile THEN the German error shows', async ({ page }, testInfo) => {
  await mock(page, 'NONE')
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/finalize`), (route) =>
    json(route, { statusCode: 400, code: 'VEHICLE_SALE_CUSTOMER_BLOCKED', message: 'Customer is blocked for invoicing.' }, 400),
  )
  await open(page, `/vehicle-stock/sales/${SALE_ID}`)
  await page.getByRole('button', { name: t.finalizeInvoice }).click()
  await page.getByRole('button', { name: t.confirm.confirmLabel }).click()

  await expect(page.getByText(deErrors.codes.VEHICLE_SALE_CUSTOMER_BLOCKED)).toBeVisible()
  await page.waitForTimeout(500) // toast slide-in
  await shot(page, testInfo, 'vehicle-sale-blocked-server-refusal-de-1280')
})
