import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }
import { createMockVehicleStockRow } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

/** AUT-1699: the vehicle journal shows date, translated type, linked document and the cost-basis sum. */
const VEHICLE_ID = 'veh-ledger-1'
const types = deVehicleStock.stockDetail.ledgerTypes

for (const width of [1280, 375]) {
  test(`WHEN the journal has purchase and workshop cost THEN type, date, document links and cost basis show (${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await mockVehicleNovaStatus(page, VEHICLE_ID)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...createMockVehicleStockRow({ id: VEHICLE_ID, make: 'Fiat', model: '500', stock_status: 'IN_STOCK' }),
          cost_basis: '9648.00',
          key_number: null,
          registration_certificate_no: null,
          reserved_for_customer_id: null,
          reserved_for_customer: null,
          location_id: null,
          ledger_entries: [
            { id: 'a', entry_type: 'PURCHASE', amount: '9348.00', posting_date: '2026-12-01', notes: null, vehicle_purchase_id: 'pu1' },
            { id: 'b', entry_type: 'WORKSHOP_COST', amount: '300.00', posting_date: '2026-12-02', notes: null, workshop_order_id: 'wo1' },
          ],
          purchases: [{ id: 'pu1', purchase_number: 'VP-2026-0001', status: 'DONE' }],
          sales: [],
          workshop_orders: [{ id: 'wo1', order_number: 'WA-2026-0007', status: 'DONE', purpose: 'STOCK_PREP' }],
        }),
      }),
    )
    const errors = trackErrors(page)
    await ensureDefaultScopeContextHandshake(page)
    const ok = (body: unknown) => (route: { fulfill: (o: object) => Promise<void> }) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), ok([]))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), ok({ data: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), ok({ data: [], open_count: 0 }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), ok({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 0, totalPages: 0 } }))
    await page.goto(`/vehicle-stock/${VEHICLE_ID}`)

    const total = page.getByTestId('ledger-total')
    await expect(page.getByText(types.PURCHASE, { exact: true })).toBeVisible()
    await expect(page.getByText(types.WORKSHOP_COST, { exact: true })).toBeVisible()
    await expect(page.getByText('PURCHASE', { exact: true })).toHaveCount(0)
    await expect(page.getByText('01.12.2026')).toBeVisible()
    await expect(page.getByRole('link', { name: 'VP-2026-0001' }).last()).toHaveAttribute('href', '/vehicle-stock/purchases/pu1')
    await expect(page.getByRole('link', { name: 'WA-2026-0007' })).toHaveAttribute('href', '/workshop/orders/wo1')
    await expect(total).toContainText('9.648,00')
    await total.scrollIntoViewIfNeeded()
    const region = page.getByRole('region', { name: deCommon.dataTable.scrollRegion })
    const regionBox = (await region.boundingBox())!
    const amountBox = (await total.locator('td').nth(1).boundingBox())!
    // On desktop the amounts are readable without scrolling; the phone scrolls inside the card.
    if (width >= 1280) expect(amountBox.x + amountBox.width, 'total amount is cut off by the scroll region').toBeLessThanOrEqual(regionBox.x + regionBox.width + 1)
    expect(errors, 'no console or network errors in the flow').toEqual([])
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
    await testInfo.attach(`vehicle-ledger-journal-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
