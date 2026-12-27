import { expect, test, type Page, type Route } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import { mockNoEmployees } from './utils/mock-employees'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { expectNoPageScroll } from './utils/phone-layout'
import { draftPurchase, fillPurchaseBase, mockPurchaseBase, watchForErrors } from './utils/vehicle-purchase-mocks'
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks'
import { deVehicleStock } from '../src/test/de-vehicleStock'

/** AUT-3579: the purchase asks for the tax case, the sale and the report use it. */
const { purchase: p, sale: s, tax } = deVehicleStock
const SALE_ID = 'sale-1'
const VEHICLE_ID = 'vehicle-1'
const WIDTHS = [1280, 375]

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const vehicle = {
  id: VEHICLE_ID, year: 2024, make: 'Volkswagen', model: 'Golf', vin: null, plate: null, color: null,
  stock_status: 'IN_STOCK', inventory_role: 'USED', mileage: null, cost_basis: '12400.00',
  first_registration_date: '2024-01-02', reserved_for_customer_id: null, reserved_for_customer: null,
  location_id: null, key_number: null, registration_certificate_no: null, ledger_entries: [], purchases: [],
  sales: [], workshop_orders: [],
}

const standardFigures = {
  tax_scheme_preview: 'STANDARD', vehicle_tax_scheme: 'STANDARD', cost_basis_preview: '10400.00',
  purchase_price_preview: '10000.00', net_price_preview: '13000.00', vat_preview: '2600.00',
  margin_vat_preview: null, gross_profit_preview: '2600.00', purchase_price_missing: false,
}
const marginFigures = {
  tax_scheme_preview: 'MARGIN', vehicle_tax_scheme: 'MARGIN', cost_basis_preview: '12400.00',
  purchase_price_preview: '12000.00', net_price_preview: '15000.00', vat_preview: null,
  margin_vat_preview: '600.00', gross_profit_preview: '2600.00', purchase_price_missing: false,
}

/** A saved draft sale of one stock car; `waiver` answers the margin-waiver call. */
async function mockDraftSale(page: Page, figures: Record<string, unknown>, waiver?: { status: number; body: unknown }) {
  await mockScopeContextHandshake(page)
  await mockNoEmployees(page)
  // The stock detail page lists the prep orders of the car.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    json(route, { data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 0, totalPages: 0 } }),
  )
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
  await mockVehicleNovaStatus(page, VEHICLE_ID)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) => json(route, { data: [], suggested_bill_to: null }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => json(route, vehicle))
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
  const sale = {
    id: SALE_ID, sale_number: 'VS-2026-0001', status: 'DRAFT', vehicle_id: VEHICLE_ID, customer_id: 'buyer-1',
    sale_price: 15600, contract_concluded_at: null, handed_over_at: null, buyer_is_consumer: true,
    gewaehrleistung_shortened_negotiated: false, gewaehrleistung_note: null, garantie_months: null,
    garantie_terms: null, trade_in_purchase: null,
    customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Kunde', email: null },
  }
  let current: Record<string, unknown> = { ...sale, ...figures }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => json(route, current))
  const calls: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/margin-waiver`), (route) => {
    calls.push(route.request().postDataJSON())
    const answer = waiver ?? { status: 200, body: { ...sale, ...standardFigures, vehicle_tax_scheme: 'MARGIN', margin_waived: true } }
    if (answer.status < 400) current = answer.body as Record<string, unknown>
    return json(route, answer.body, answer.status)
  })
  return calls
}

for (const width of WIDTHS) {
  test.describe(`Vehicle tax type (AUT-3579) ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN a dealer sells to us THEN the tax case is required before receiving', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockPurchaseBase(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) =>
        json(route, draftPurchase('purchase-1', { vin: 'WVWZZZ1JZXW000001', tax_basis: null }), 201),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/purchase-1'), (route) =>
        json(route, draftPurchase('purchase-1', { vin: 'WVWZZZ1JZXW000001', tax_basis: route.request().postDataJSON()?.tax_basis ?? null })),
      )
      await new AutoCorePage(page, p.title).navigate('/vehicle-stock/purchases/new')
      await fillPurchaseBase(page)

      const receive = page.getByRole('button', { name: p.receive })
      await expect(receive).toHaveAccessibleDescription(p.tax.reasonBasis)
      await expect(page.getByText(p.tax.reasonBasis)).toBeVisible()
      await expect(receive).toBeDisabled()
      await expectNoPageScroll(page)
      await testInfo.attach(`purchase-tax-case-missing-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByLabel(new RegExp(`^${p.tax.basis}`)).selectOption('EU_TAX_FREE')
      await expect(receive).toHaveAccessibleDescription(p.tax.reasonInvoice)
      await page.getByLabel(new RegExp(`^${p.tax.invoiceNumber}`)).fill('IT-2026-77')
      await expect(page.getByTestId('purchase-sale-scheme')).toContainText(tax.standard)
      await expect(page.getByText(p.tax.reasonInvoice)).toHaveCount(0)
      await expect(receive).toBeEnabled()
      await testInfo.attach(`purchase-tax-eu-standard-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test('WHEN the sale is standard-taxed THEN net, VAT and gross are shown', async ({ page }, testInfo) => {
      await mockDraftSale(page, standardFigures)
      await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

      await expect(page.getByTestId('sale-preview-net')).toContainText('13.000,00')
      await expect(page.getByTestId('sale-preview-vat')).toContainText('2.600,00')
      await expect(page.getByTestId('sale-preview-vat')).toContainText('20')
      await expect(page.getByTestId('sale-preview-gross')).toContainText('15.600,00')
      await expect(page.getByTestId('sale-preview-gross-profit')).toContainText('2.600,00')
      await expect(page.getByTestId('sale-preview-margin-vat')).toHaveCount(0)
      await expect(page.getByRole('button', { name: s.waiver.apply })).toHaveCount(0)
      await expectNoPageScroll(page)
      await testInfo.attach(`sale-standard-net-vat-gross-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN the margin scheme is waived THEN a warning asks first and the sale turns standard', async ({ page }, testInfo) => {
      const calls = await mockDraftSale(page, marginFigures)
      await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

      await page.getByRole('button', { name: s.waiver.apply }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText(s.waiver.warning)
      await testInfo.attach(`sale-margin-waiver-dialog-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(calls).toEqual([])
      await dialog.getByRole('button', { name: s.waiver.confirm }).click()

      await expect(page.getByRole('button', { name: s.waiver.revert })).toBeVisible()
      await expect(page.getByTestId('sale-preview-net')).toContainText('13.000,00')
      expect(calls).toEqual([{ waived: true }])
      await testInfo.attach(`sale-margin-waived-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN the purchase has no tax case THEN invoicing is disabled and links to the purchase', async ({ page }, testInfo) => {
      await mockDraftSale(page, { ...marginFigures, tax_unconfirmed_purchase_id: 'purchase-1' })
      await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

      await expect(page.getByTestId('disabled-reason')).toHaveText(s.blockedTaxUnconfirmed)
      await expect(page.getByRole('button', { name: s.finalizeInvoice })).toBeDisabled()
      await expect(page.getByRole('link', { name: s.taxUnconfirmedLink })).toHaveAttribute('href', '/vehicle-stock/purchases/purchase-1')
      await expectNoPageScroll(page)
      await testInfo.attach(`sale-tax-unconfirmed-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN old stock has no tax case THEN the purchase page saves it', async ({ page }, testInfo) => {
      await mockPurchaseBase(page)
      let saved: unknown
      const stored = () =>
        draftPurchase('purchase-1', {
          vin: 'WVWZZZ1JZXW000001', status: 'RECEIVED', vehicle_id: VEHICLE_ID,
          tax_basis: saved ? 'DEALER_MARGIN' : null,
        })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/purchase-1'), (route) => json(route, stored()))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/purchase-1/reversal'), (route) =>
        json(route, { eligible: false, blockedCode: null }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/purchase-1/tax-basis'), (route) => {
        saved = route.request().postDataJSON()
        return json(route, stored(), 201)
      })
      await new AutoCorePage(page, p.title).navigate('/vehicle-stock/purchases/purchase-1')

      const confirm = page.getByRole('button', { name: p.tax.confirm })
      await expect(confirm).toBeDisabled()
      await page.getByLabel(new RegExp(`^${p.tax.basis}`)).selectOption('DEALER_MARGIN')
      await expectNoPageScroll(page)
      await testInfo.attach(`purchase-tax-confirm-old-stock-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      await confirm.click()

      await expect(confirm).toHaveCount(0)
      expect(saved).toEqual({ tax_basis: 'DEALER_MARGIN' })
    })
  })
}

test('WHEN the waiver is refused THEN the error is shown and the sale stays margin-taxed', async ({ page }, testInfo) => {
  await mockDraftSale(page, marginFigures, { status: 409, body: { code: 'VEHICLE_SALE_MARGIN_WAIVER_NOT_APPLICABLE', message: 'x' } })
  await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

  await page.getByRole('button', { name: s.waiver.apply }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: s.waiver.confirm }).click()

  await expect(page.getByText('Dieses Fahrzeug ist nicht differenzbesteuert.')).toBeVisible()
  await expect(page.getByTestId('sale-preview-margin-vat')).toBeVisible()
  await testInfo.attach('sale-margin-waiver-refused-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('WHEN a demo car is in stock THEN "Verkaufen" is enabled', async ({ page }, testInfo) => {
  await mockDraftSale(page, standardFigures)
  await mockVehicleNovaStatus(page, VEHICLE_ID)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
    json(route, { ...vehicle, inventory_role: 'DEMO' }),
  )
  await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

  await expect(page.getByRole('button', { name: deVehicleStock.stockDetail.sell })).toBeEnabled()
  await testInfo.attach('demo-detail-sell-enabled-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

const position = (id: string, line_type: string, description: string, total: string, target: string | null = null) => ({
  id, line_type, position: 0, description, quantity: '1', unit_price_gross: total, total_gross: total,
  discount_target_line_id: target,
})
const soldWithPositions = {
  ...standardFigures,
  sale_price: 15714,
  total_gross: '15714',
  lines: [
    position('car', 'VEHICLE', '', '15600'),
    position('wheels', 'ACCESSORY', 'Winterräder auf Alufelgen 17 Zoll', '595'),
    position('transfer', 'TRANSFER', 'Überstellung', '119'),
    position('discount', 'DISCOUNT', 'Treuerabatt', '600', 'car'),
  ],
}

test.describe('Vehicle sale positions (AUT-4545)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN a sale has positions THEN they fit the phone with 44px targets and the total', async ({ page }, testInfo) => {
    await mockDraftSale(page, soldWithPositions)
    await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

    const total = page.getByTestId('sale-lines-total')
    await expect(total).toContainText('15.714,00')
    const remove = page.getByRole('button', { name: 'Winterräder auf Alufelgen 17 Zoll entfernen' })
    await expect(async () => {
      const box = await remove.boundingBox()
      expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(44)
      expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }).toPass()
    await expectNoPageScroll(page)
    await total.scrollIntoViewIfNeeded()
    await testInfo.attach('sale-positions-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a discount is added THEN the dialog takes its target and amount', async ({ page }, testInfo) => {
    await mockDraftSale(page, soldWithPositions)
    await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

    await page.getByRole('button', { name: s.lines.add, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: s.lines.type }).click()
    await page.getByRole('option', { name: s.lines.types.DISCOUNT }).click()
    await dialog.getByLabel(s.lines.name).fill('Messeaktion')
    await dialog.getByLabel(s.lines.discountAmount).fill('250')

    await expect(dialog.getByRole('button', { name: s.lines.save })).toBeEnabled()
    await expect(dialog.getByRole('combobox', { name: s.lines.target })).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach('sale-position-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Vehicle sale NoVA (AUT-4555)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN NoVA is added at an Austrian site THEN the dialog proposes the tax base', async ({ page }, testInfo) => {
    await mockDraftSale(page, soldWithPositions)
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      json(route, {
        userId: 'user-1', email: 'admin@example.com', activeTenant: { id: 'tenant-1', name: 'Test', slug: 'test' },
        activeRole: 'ADMIN', activeSiteId: 'site-1', memberships: [], locale: 'de', effectiveLocale: 'de',
        defaultLocale: 'de', formatLocale: 'de-AT',
        effectiveCapabilities: { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: false },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/nova-line`), (route) =>
      json(route, { net_price: '13095.00', tax_date: '2026-03-02', co2_g_km: 160, contract_date: null, paid: null }),
    )
    await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

    await page.getByRole('button', { name: s.nova.add, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: s.nova.title })
    await expect(dialog.getByLabel(s.nova.netBase)).toHaveValue(/13\.095/)
    await expect(dialog.getByRole('button', { name: s.nova.take })).toBeEnabled()
    await expectNoPageScroll(page)
    await testInfo.attach('vehicle-sale-nova-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Vehicle sale internal order (AUT-4551)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN a position of an open order is removed THEN the sale asks what happens to it', async ({ page }, testInfo) => {
    const order = { id: 'wo-1', order_number: 'WO-2026-0007', open: true }
    await mockDraftSale(page, {
      ...soldWithPositions,
      open_internal_order: { id: order.id, order_number: order.order_number },
      lines: soldWithPositions.lines.map((line) => (line.id === 'wheels' ? { ...line, internal_order: order } : line)),
    })
    await page.goto(`/vehicle-stock/sales/${SALE_ID}`)

    await page.getByRole('button', { name: 'Winterräder auf Alufelgen 17 Zoll entfernen' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('radio', { name: s.lines.internalOrder.remove })).toBeVisible()
    await expect(dialog.getByRole('radio', { name: s.lines.internalOrder.keep })).toBeVisible()
    await expect(dialog.getByRole('button', { name: s.lines.remove })).toBeDisabled()
    await expectNoPageScroll(page)
    await testInfo.attach('sale-remove-position-on-order-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

const totals = (count: number, margin: string, net: string) => ({
  count, gross_margin_total: margin, sale_price_total: net, gross_margin_known_count: count,
  gross_margin_unknown_count: 0, gross_margin_average: null,
})

for (const [state, margin, standard] of [
  ['both', totals(1, '500.00', '9500.00'), totals(2, '2600.00', '26000.00')],
  ['empty', totals(0, '0.00', '0.00'), totals(0, '0.00', '0.00')],
] as const) {
  test(`WHEN the sales report is opened THEN both tax types are totalled separately (${state})`, async ({ page }, testInfo) => {
    await mockScopeContextHandshake(page)
    await mockNoEmployees(page)
    await mockVehicleStockReports(page, {
      marginReport: {
        data: [],
        meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
        totals: { ...totals(margin.count + standard.count, '0.00', '0.00'), by_inventory_role: {}, by_tax_scheme: { MARGIN: margin, STANDARD: standard } },
      },
    })
    await page.goto('/vehicle-stock/reports?tab=margin&from=2026-10-01&to=2026-12-31')

    const list = page.getByTestId('margin-tax-scheme-totals')
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await expect(list).toContainText(tax.margin)
    await expect(list).toContainText(tax.standard)
    await testInfo.attach(`report-tax-type-totals-${state}-de-1280`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
}
