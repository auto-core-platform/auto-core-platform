import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import { trackErrors } from './utils/track-errors'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }
import { draftPurchase, fillPurchaseBase, mockPurchaseBase } from './utils/vehicle-purchase-mocks'

/** AUT-1697: the stock detail shows price, days in stock, margin, location, plate, kind and the purchase origin. */
const VEHICLE_ID = 'veh-key-1'
// 220 Vienna calendar days before today, at noon UTC: stable across DST changes and the UTC/Vienna midnight gap.
const viennaToday = formatLocalDateInZone(new Date(), 'Europe/Vienna')
const RECEIVED = new Date(Date.parse(`${viennaToday}T12:00:00Z`) - 220 * 86_400_000).toISOString()

const stockVehicle = {
  id: VEHICLE_ID, year: 2021, make: 'Volvo', model: 'V60', vin: 'YV1ZZZ', plate: 'W-12345X', color: null,
  stock_status: 'IN_STOCK', inventory_role: 'USED', mileage: 42000, cost_basis: 20000,
  stock_received_at: RECEIVED, location: { id: 'loc-1', name: 'Vehicle Lot' },
  reserved_for_customer_id: null, location_id: 'loc-1', key_number: null, registration_certificate_no: null,
  ledger_entries: [], sales: [], workshop_orders: [],
  purchases: [{
    id: 'pur-1', purchase_number: 'VP-2026-0001', status: 'RECEIVED',
    vendor: null, customer: { id: 'cust-1', first_name: 'Pilot', last_name: 'Customer', company_name: null },
  }],
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockApi(page: Page, opts: { listing: 'price' | 'none'; vehicle?: object }) {
  await ensureDefaultScopeContextHandshake(page)
  await mockVehicleNovaStatus(page, VEHICLE_ID)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    json(route, { data: [], open_count: 0 }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
    json(route, opts.vehicle ?? stockVehicle),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    json(route, { data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 0, totalPages: 0 } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing/price-history`), (route) =>
    json(route, { items: [] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) =>
    opts.listing === 'price'
      ? json(route, { id: 'l1', revision: 1, listing_ref: 'L1', description_language: 'DE', price_display: { price_gross_eur: '24990.00' }, photos: [], channels: [] })
      : json(route, { code: 'VEHICLE_STOCK_PURCHASE_REQUIRED', message: 'Stock purchase required' }, 400),
  )
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const viewport of [{ width: 375, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`Stock detail key figures (AUT-1697) ${viewport.width}`, () => {
    test.use({ viewport })

    test('WHEN the vehicle has a listing price THEN price, days, margin, location, plate and origin links show at the top', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockApi(page, { listing: 'price' })
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

      await expect(page.getByTestId('stock-figure-price')).toContainText(/24\.990/)
      await expect(page.getByTestId('stock-figure-days')).toContainText('220 Tage')
      await expect(page.getByTestId('stock-figure-margin')).toContainText(/4\.990/)
      await expect(page.getByTestId('stock-figure-location')).toContainText('Stellplatz')
      await expect(page.getByTestId('stock-figure-location')).toContainText('Vehicle Lot')
      await expect(page.getByTestId('stock-figure-plate')).toContainText('W-12345X')
      await expect(page.getByTestId('stock-figure-kind')).toContainText(deVehicleStock.stockDetail.kindValues.USED)
      await expect(page.getByTestId('stock-origin-purchase').getByRole('link', { name: 'VP-2026-0001' })).toHaveAttribute('href', '/vehicle-stock/purchases/pur-1')
      await expect(page.getByTestId('stock-origin-seller').getByRole('link', { name: 'Pilot Customer' })).toHaveAttribute('href', '/customers/cust-1')
      if (viewport.width === 375) await expectNoPageScroll(page)
      await shot(page, testInfo, `stock-detail-key-figures-de-${viewport.width}`)
      expect(errors).toEqual([])
    })
  })
}

test.describe('Stock detail key figures empty states (AUT-1697)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN there is no purchase, plate or location THEN placeholders show and the listing is not requested', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockApi(page, {
      listing: 'none',
      vehicle: { ...stockVehicle, plate: null, location: null, stock_received_at: null, purchases: [] },
    })
    await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

    await expect(page.getByTestId('stock-figure-price')).toContainText('–')
    await expect(page.getByRole('link', { name: deVehicleStock.stockDetail.setPrice })).toHaveCount(0)
    await expect(page.getByTestId('stock-figure-days')).toContainText(deVehicleStock.stockDetail.noReceivedAt)
    await expect(page.getByTestId('stock-figure-location')).toContainText('Stellplatz')
    await expect(page.getByTestId('stock-figure-location')).toContainText('Kein Stellplatz')
    await expect(page.getByTestId('stock-figure-plate')).toContainText(deVehicleStock.stockDetail.noPlate)
    await expect(page.getByTestId('stock-origin')).toContainText(deVehicleStock.stockDetail.noOrigin)
    await shot(page, testInfo, 'stock-detail-key-figures-empty-de-375')
    expect(errors).toEqual([])
  })
})

test.describe('Stock detail value formats (AUT-1698)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN mileage and first registration are shown THEN they read "21.800 km" and "15.03.2021" and edit stays raw', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockApi(page, {
      listing: 'price',
      vehicle: { ...stockVehicle, mileage: 21800, first_registration_date: '2021-03-15T00:00:00.000Z' },
    })
    await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

    await expect(page.getByText('21.800 km', { exact: true })).toBeVisible()
    await expect(page.getByText('15.03.2021', { exact: true })).toBeVisible()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'stock-detail-formats-de-375')
    await page.getByText('15.03.2021', { exact: true }).scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'stock-detail-first-registration-de-375')

    await page.getByText('21.800 km', { exact: true }).click()
    await expect(page.locator('input[value="21800"]')).toBeVisible()
    await page.getByText('15.03.2021', { exact: true }).click()
    await expect(page.locator('input[value="2021-03-15"]')).toBeVisible()
    expect(errors).toEqual([])
  })
})

for (const viewport of [{ width: 375, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`Stock detail compact texts (AUT-2448) ${viewport.width}`, () => {
    test.use({ viewport })

    test('WHEN the detail has empty fields and a price THEN no repeated edit hint shows and Verkaufspreis shows the full price', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockApi(page, { listing: 'price' })
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

      await expect(page.getByTestId('stock-figure-price')).toContainText(/24\.990/)
      await expect(page.getByTestId('stock-figure-price')).not.toContainText('…')
      await expect(page.getByText('Zum Bearbeiten klicken')).toHaveCount(0)
      if (viewport.width === 375) await expectNoPageScroll(page)
      await shot(page, testInfo, `stock-detail-no-edit-hint-price-de-${viewport.width}`)
      expect(errors).toEqual([])
    })
  })
}

test.describe('Stock detail site change (AUT-3590)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN "Standort wechseln" is opened on a phone THEN site and parking lot can be chosen without page scroll', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockApi(page, { listing: 'price' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      json(route, [
        { id: 'site-wien', code: 'WIEN', name: 'Wien', legalEntityId: 'le-1' },
        { id: 'site-graz', code: 'GRAZ', name: 'Graz', legalEntityId: 'le-1' },
      ]),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/move-targets`), (route) =>
      json(route, { sites: [{ id: 'site-graz', name: 'Graz', lots: [{ id: 'lot-graz', name: 'Hof Graz' }] }] }),
    )
    await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

    await page.getByRole('button', { name: deVehicleStock.moveSite.action }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: deVehicleStock.moveSite.site }).selectOption('site-graz')
    await dialog.getByRole('combobox', { name: deVehicleStock.moveSite.lot }).selectOption('lot-graz')

    await expect(dialog.getByRole('button', { name: deVehicleStock.moveSite.submit })).toBeEnabled()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'stock-move-site-dialog-de-375')
    expect(errors).toEqual([])
  })
})

test.describe('Pickerl from purchase to sale (AUT-3604)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN a Pickerl month is entered at the purchase THEN the detail and the sale show it and warn when expired', async ({ page }, testInfo) => {
    // What the server computes from the record the receipt writes: an expired sticker.
    await mockApi(page, { listing: 'price', vehicle: { ...stockVehicle, pickerl_due: { due_month: '2025-02', status: 'OVERDUE' } } })
    await mockPurchaseBase(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => json(route, { data: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) => json(route, []))
    const problems = trackErrors(page)
    const posts: Array<Record<string, unknown>> = []
    const draft = () => draftPurchase('pur-pickerl', { vin: 'WVWZZZ1JZXW000001', ...posts.at(-1) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      posts.push(route.request().postDataJSON())
      return json(route, draft(), 201)
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/pur-pickerl'), (route) => json(route, draft()))
    await page.goto('/vehicle-stock/purchases/new')
    await fillPurchaseBase(page)
    await page.getByLabel(deVehicleStock.purchase.pickerl.label).fill('02/2025')
    await expect.poll(() => posts.at(-1)?.pickerl_valid_until).toBe('2025-02')
    await expect(page.getByText(deVehicleStock.shared.saved, { exact: true })).toBeVisible()

    await page.goto(`/vehicle-stock/${VEHICLE_ID}`)
    await expect(page.getByTestId('stock-figure-pickerl')).toContainText('02/2025 – abgelaufen')

    await page.goto(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`)
    const hint = page.getByTestId('sale-pickerl')
    await expect(hint).toContainText('Pickerl abgelaufen (bis 02/2025)')
    await hint.scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'aut3604-sale-pickerl-expired-de-375')
    expect(problems).toEqual([])
  })
})

test.describe('Stock detail of a sold car (AUT-3598)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN the car is sold THEN status, buyer, links and figures show and the listing is not requested', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockApi(page, {
      listing: 'none',
      vehicle: {
        ...stockVehicle,
        stock_status: null, inventory_role: 'CUSTOMER', stock_received_at: null, cost_basis: 0,
        sold_sale: {
          id: 'sale-1', sale_number: 'VS-2026-0007', sold_on: RECEIVED, buyer_name: 'Susi Sorglos',
          sale_price: '24990.00', days_to_sell: 41, cost_basis_snapshot: '20000.00', gross_margin_eur: '825.00',
          invoice: { id: 'inv-1', invoice_number: 'RE-2026-0007' },
        },
      },
    })
    await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

    const notice = page.getByTestId('stock-sold-notice')
    await expect(notice).toContainText('Susi Sorglos')
    await expect(notice.getByRole('link', { name: 'Verkauf VS-2026-0007' })).toHaveAttribute('href', '/vehicle-stock/sales/sale-1')
    await expect(notice.getByRole('link', { name: 'Rechnung RE-2026-0007' })).toHaveAttribute('href', '/sales/invoices/inv-1')
    await expect(notice.getByRole('link', { name: deVehicleStock.stockDetail.sold.vehicleFile })).toHaveAttribute('href', `/vehicles/${VEHICLE_ID}`)
    await expect(page.getByTestId('stock-figure-days')).toContainText('41 Tage')
    await expect(page.getByTestId('stock-figure-margin')).toContainText(/825/)
    await expect(page.getByRole('button', { name: deVehicleStock.reservation.reserve })).toHaveCount(0)
    await expect(page.getByRole('button', { name: deVehicleStock.listing.title })).toHaveCount(0)
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'stock-detail-sold-de-375')
    expect(errors).toEqual([])
  })
})

test.describe('Test drive from the stock detail (AUT-3595)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN a test drive is recorded THEN the protocol opens and the same car can then be sold', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockApi(page, { listing: 'price' })
    const drive = {
      id: 'td-1', vehicleId: VEHICLE_ID, startsAt: RECEIVED, endsAt: RECEIVED, plate: 'W-12345X', mileageOut: 42000,
      knownDamages: null, driverName: 'Max Mustermann', driverCompanyName: null, driverAddress: 'Gasse 1, 1010 Wien',
      driverPhone: null, licenceChecked: true, licenceCheckedName: 'Anna Huber',
    }
    let posted: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/test-drives`), (route) => {
      if (route.request().method() !== 'POST') return json(route, { data: [] })
      posted = route.request().postDataJSON() as Record<string, unknown>
      return json(route, drive, 201)
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/test-drives/td-1'), (route) =>
      json(route, {
        ...drive, make: 'Volvo', model: 'V60', vin: 'YV1ZZZ',
        operator: { name: 'Demo Autohaus GmbH', addressStreet: 'Ring 1', addressZip: '1010', addressCity: 'Wien', phone: null, email: null },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      json(route, {
        data: [{ id: 'cust-max', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: null }],
        meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales'), (route) =>
      json(route, { data: [], meta: { total: 0, page: 1, pageSize: 20, pageCount: 0 } }),
    )
    await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

    // Five clicks: action, customer field, customer, licence, save.
    await page.getByRole('button', { name: deVehicleStock.testDrive.action, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: deVehicleStock.testDrive.title })
    await dialog.getByRole('combobox', { name: deVehicleStock.testDrive.customer }).click()
    await page.getByRole('option', { name: /Max Mustermann/ }).click()
    await dialog.getByRole('checkbox', { name: deVehicleStock.testDrive.licence }).click()
    await shot(page, testInfo, 'test-drive-dialog-de-375')
    await dialog.getByRole('button', { name: deVehicleStock.testDrive.save }).click()

    await expect(page).toHaveURL(/\/vehicle-stock\/test-drives\/td-1\/print$/)
    await expect(page.getByRole('heading', { name: deVehicleStock.testDrive.print.title })).toBeVisible()
    await expect(page.getByText('Max Mustermann')).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicleStock.testDrive.print.print })).toBeVisible()
    expect(posted).toMatchObject({ customerId: 'cust-max', driverName: 'Max Mustermann', plate: 'W-12345X', licenceChecked: true })
    await expect(page.getByText('Datum, Ort')).toHaveCount(2)
    await expectNoPageScroll(page)
    await testInfo.attach('test-drive-protocol-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await page.getByRole('link', { name: deVehicleStock.testDrive.print.back }).click()
    await page.getByRole('button', { name: deVehicleStock.stockDetail.sell, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/vehicle-stock/sales/new\\?vehicleId=${VEHICLE_ID}`))
    expect(errors).toEqual([])
  })
})
