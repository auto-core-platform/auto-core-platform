import { expect, test, type Page, type Route, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/** AUT-3982: the sale of a car that is lent out is blocked, reservations warn. */
const VEHICLE_ID = 'veh-loan-1'
const SALE_ID = 'sale-loan-1'
const t = deVehicleStock.sale

const customer = createMockCustomer({ id: 'cust-susi', first_name: 'Susi', last_name: 'Sorglos' })

// Times relative to now: nothing here depends on a fixed calendar date.
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

const loaner = (status: 'RESERVED' | 'HANDED_OVER', from: number) => ({
  id: `booking-${status}`,
  status,
  planned_from: inDays(from),
  planned_to: inDays(from + 2),
  customer: { id: 'cust-max', first_name: 'Max', last_name: 'Mustermann', company_name: null },
})

const vehicle = {
  id: VEHICLE_ID, year: 2022, make: 'Volvo', model: 'V60', vin: null, plate: null, color: null,
  stock_status: 'IN_STOCK', inventory_role: 'USED', mileage: 1000, cost_basis: 10000,
  first_registration_date: '2022-01-02', reserved_for_customer_id: null, reserved_for_customer: null,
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

async function openSale(page: Page, loanerBookings: ReturnType<typeof loaner>[]) {
  const bodies: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    [`/api/vehicle-stock/${VEHICLE_ID}/listing`, null],
    ['/api/employees', createMockListResponse([])],
    [`/api/vehicle-stock/${VEHICLE_ID}`, { ...vehicle, loaner_bookings: loanerBookings }],
    [`/api/vehicles/${VEHICLE_ID}/notices`, { data: [], open_count: 0 }],
    [`/api/vehicles/${VEHICLE_ID}/parties`, { data: [], suggested_bill_to: null }],
    [`/api/vehicle-sales/${SALE_ID}`, sale],
    ['/api/customers', createMockListResponse([customer])],
    [`/api/customers/${customer.id}`, customer],
  ]
  await mockVehicleNovaStatus(page, VEHICLE_ID)
  for (const [path, body] of bodies) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, body))
  }
  await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`)
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

for (const viewport of [{ name: '1280', width: 1280 }, { name: '375', width: 375 }]) {
  test.describe(`Sale of a loaner car (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: 844 } })

    test('WHEN the car is lent out THEN invoicing is disabled with customer and return date', async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await openSale(page, [loaner('HANDED_OVER', -1)])

      const notice = page.getByTestId('sale-loan')
      await expect(notice).toContainText(t.loan.onLoanTitle)
      await expect(notice).toContainText(/Bei Max Mustermann · Rückgabe \d{2}\.\d{2}\.\d{4}/)
      await expect(page.getByRole('button', { name: t.finalizeInvoice })).toBeDisabled()
      await expect(page.getByText(t.loan.finalizeBlocked)).toBeVisible()
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await shot(page, testInfo, `vehicle-sale-on-loan-de-${viewport.name}`)
    })

    test('WHEN the car has an open reservation THEN the sale and the confirmation name it', async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await openSale(page, [loaner('RESERVED', 3)])

      const notice = page.getByTestId('sale-loan')
      await expect(notice).toContainText('Reserviert für Max Mustermann')
      await expect(notice).toContainText(t.loan.reservationHint)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `vehicle-sale-loan-reservation-de-${viewport.name}`)

      await page.getByRole('button', { name: t.finalizeInvoice }).click()
      await expect(page.getByRole('alertdialog')).toContainText('Warnung: Ersatzwagen für Max Mustermann ab')
      expect(errors).toEqual([])
      await shot(page, testInfo, `vehicle-sale-loan-confirm-de-${viewport.name}`)
    })
  })
}

test('WHEN the car has no loan THEN there is no notice and invoicing is enabled', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  await openSale(page, [])

  await expect(page.getByRole('button', { name: t.finalizeInvoice })).toBeEnabled()
  await expect(page.getByTestId('sale-loan')).toHaveCount(0)
  expect(errors).toEqual([])
  await shot(page, testInfo, 'vehicle-sale-no-loan-de-1280')
})

test('WHEN the car was lent out meanwhile THEN the server refusal shows in German', async ({ page }, testInfo) => {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/finalize`), (route) =>
    json(route, { statusCode: 409, code: 'VEHICLE_SALE_ON_LOAN', message: 'Vehicle is out on loan.', customerName: 'Max Mustermann', returnDate: '01.02.2030 10:00' }, 409),
  )
  await openSale(page, [])
  await page.getByRole('button', { name: t.finalizeInvoice }).click()
  await page.getByRole('button', { name: t.confirm.confirmLabel }).click()

  const message = deErrors.codes.VEHICLE_SALE_ON_LOAN.replace('{{customerName}}', 'Max Mustermann').replace('{{returnDate}}', '01.02.2030 10:00')
  await expect(page.getByText(message)).toBeVisible()
  await shot(page, testInfo, 'vehicle-sale-on-loan-server-refusal-de-1280')
})

test.describe('Sale paid with a loan (375)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN bank and amount are filled THEN the financing dialog can be saved on a phone', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openSale(page, [])

    await page.getByRole('button', { name: t.financing.edit }).click()
    const dialog = page.getByTestId('vehicle-sale-financing-dialog')
    await dialog.getByLabel(t.financing.bank, { exact: true }).fill('Demo Autobank')
    await dialog.getByLabel(t.financing.amount).fill('9000')

    await expect(dialog.getByRole('button', { name: t.financing.save })).toBeEnabled()
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await shot(page, testInfo, 'vehicle-sale-financing-dialog-de-375')
  })
})
