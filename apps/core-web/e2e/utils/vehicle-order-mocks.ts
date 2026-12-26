import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

/** Mocks of the vehicle order pages (AUT-4544). Dates are fixtures, not compared with today. */
export function createMockVehicleOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'vehicle-order-a11y-1',
    site_id: 'site-1',
    order_number: 'VO-2026-0001',
    status: 'ORDERED',
    make: 'Volkswagen',
    model: 'Golf',
    variant: 'Style 1.5 TSI',
    vendor_id: 'vendor-order-1',
    vendor_name: 'Nordstern Fahrzeuggroßhandel',
    supplier_order_number: 'NS-4711',
    promised_date: '2026-03-02',
    expected_date: '2026-03-16',
    overdue: ['EXPECTED'],
    at_risk: true,
    color: 'Silber',
    interior: null,
    model_year: 2026,
    inventory_role: 'NEW',
    list_price_net: '31000.00',
    expected_purchase_price_net: '26500.00',
    expected_tax_basis: 'VAT_SHOWN',
    cancel_reason: null,
    customer_id: null,
    customer_name: null,
    agreed_price_gross: null,
    seller_employee_id: null,
    contract_date: null,
    deposit_note: null,
    signature_state: 'NONE',
    documents: [],
    customer_changes: [],
    options: [{ id: 'option-1', code: 'WR1', text: 'Winterräder', list_price_net: '900.00' }],
    date_changes: [
      {
        id: 'change-1',
        kind: 'EXPECTED',
        old_date: '2026-03-02',
        new_date: '2026-03-16',
        reason: 'Lieferant verschiebt',
        source: 'MANUAL',
        user_name: 'Olga Owner',
        createdAt: '2026-02-20T09:30:00.000Z',
      },
    ],
    createdAt: '2026-02-01T08:00:00.000Z',
    updatedAt: '2026-02-20T09:30:00.000Z',
    ...overrides,
  }
}

/** The list, one order and the supplier it names. */
export async function mockVehicleOrders(page: Page, overrides: Record<string, unknown> = {}) {
  const order = createMockVehicleOrder(overrides)
  const answer = async (path: RegExp, body: unknown) => {
    await page.route(path, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
  }
  await answer(AutoCorePage.apiRouteMatcher('/api/vehicle-orders'), { data: [order], meta: { total: 1, page: 1, limit: 25 } })
  await answer(AutoCorePage.apiRouteMatcher(`/api/vehicle-orders/${order.id}`), order)
  await answer(AutoCorePage.apiRouteMatcher(`/api/vendors/${order.vendor_id}`), {
    id: order.vendor_id,
    name: order.vendor_name,
  })
  // The customer card names the seller.
  await answer(AutoCorePage.apiRouteMatcher('/api/employees'), { data: [] })
}
