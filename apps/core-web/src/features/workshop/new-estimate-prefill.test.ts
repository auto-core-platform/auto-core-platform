import { describe, expect, it } from 'vitest'

import {
  buildNewEstimateHref,
  newEstimateOrderPath,
  readNewEstimatePrefill,
} from './new-estimate-prefill'

const CUSTOMER = '11111111-1111-4111-8111-111111111111'
const VEHICLE = '22222222-2222-4222-8222-222222222222'

describe('new estimate prefill', () => {
  it('round-trips customer and vehicle through the href', () => {
    const href = buildNewEstimateHref({ customerId: CUSTOMER, vehicleId: VEHICLE })
    const url = new URL(href, 'http://x')
    expect(url.pathname).toBe('/workshop/estimates')
    expect(url.searchParams.get('action')).toBe('estimate.create')
    const search = url.searchParams
    expect(readNewEstimatePrefill(search)).toEqual({ customerId: CUSTOMER, vehicleId: VEHICLE })
  })

  it('opens without context and ignores malformed ids', () => {
    expect(buildNewEstimateHref()).toBe('/workshop/estimates?action=estimate.create')
    expect(readNewEstimatePrefill(new URLSearchParams('quoteCustomerId=nope&quoteVehicleId='))).toEqual({
      customerId: undefined,
      vehicleId: undefined,
    })
  })

  it('points the order link at the task that gets the cursor', () => {
    expect(newEstimateOrderPath('o1', 't1')).toBe('/workshop/orders/o1?focusTask=t1')
    expect(newEstimateOrderPath('o1')).toBe('/workshop/orders/o1')
  })
})
