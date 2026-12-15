import { describe, expect, it } from 'vitest'
import { DEMO_TOUR_STATIONS, isDemoAgentHiddenPath, resolveDemoRoute, type DemoIds } from './demo-agent-routes'

const ids: DemoIds = {
  workshopOrderId: 'wo-1',
  invoiceId: 'inv-1',
  purchaseOrderId: null,
  vehicleStockId: 'veh-1',
  demoLicensePlate: 'W-123AB',
  bookingSlug: 'demo-werkstatt',
  latestBookingOrderId: null,
  latestBookingOrderStatus: null,
  latestBookingPlate: null,
  latestBookingStartAt: null,
}

describe('resolveDemoRoute', () => {
  it('fills :demo with the tenant record id', () => {
    expect(resolveDemoRoute('/workshop/orders/:demo/check-in', ids)).toEqual({
      kind: 'resolved',
      path: '/workshop/orders/wo-1/check-in',
      usedFallback: false,
    })
    expect(resolveDemoRoute('/vehicle-stock/:demo', ids)).toMatchObject({
      path: '/vehicle-stock/veh-1',
    })
  })

  it('falls back to the list view when the tenant has no record', () => {
    expect(resolveDemoRoute('/purchase-orders/:demo', ids)).toEqual({
      kind: 'resolved',
      path: '/purchase-orders',
      usedFallback: true,
    })
    expect(resolveDemoRoute('/sales/invoices/:demo', null)).toMatchObject({
      path: '/sales/invoices',
      usedFallback: true,
    })
  })

  it('keeps plain in-app routes and refuses external or unknown demo routes', () => {
    expect(resolveDemoRoute('workshop/board/', ids)).toMatchObject({
      path: '/workshop/board',
    })
    expect(resolveDemoRoute('https://example.com', ids).kind).toBe('invalid')
    expect(resolveDemoRoute('/customers/:demo', ids).kind).toBe('invalid')
    expect(resolveDemoRoute('/vehicle-intake', ids).kind).toBe('invalid')
  })

  it('lists only stations whose routes exist in the app', () => {
    for (const station of DEMO_TOUR_STATIONS) {
      expect(resolveDemoRoute(station.route, ids).kind).toBe('resolved')
    }
  })
})

describe('isDemoAgentHiddenPath', () => {
  it('hides the widget on public pages and print views only', () => {
    expect(isDemoAgentHiddenPath('/login')).toBe(true)
    expect(isDemoAgentHiddenPath('/login/email-link')).toBe(true)
    expect(isDemoAgentHiddenPath('/book/garage')).toBe(true)
    expect(isDemoAgentHiddenPath('/approve/token')).toBe(true)
    expect(isDemoAgentHiddenPath('/workshop/loaner-bookings/1/print')).toBe(true)
    expect(isDemoAgentHiddenPath('/workshop/orders')).toBe(false)
  })
})
