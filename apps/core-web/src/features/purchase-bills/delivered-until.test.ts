// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { deliveryOffer } from './delivered-until'

const november = { receivedOn: '2026-11-28', deliveryNoteNumber: 'LS-1', quantity: 6 }
const december = { receivedOn: '2026-12-03', deliveryNoteNumber: null, quantity: 4 }

/** 10 ordered pieces: 6 arrived on 28 November, 4 on 3 December. */
const item = (billedElsewhere = 0, received = 10) => ({
  quantityReceived: received,
  quantityBilledElsewhere: billedElsewhere,
  quantityPending: Math.max(0, received - billedElsewhere),
  deliveries: [november, december],
})

describe('deliveryOffer (AUT-4880)', () => {
  it('offers 6 up to 30 November and 10 without a day', () => {
    expect(deliveryOffer(item(), '2026-11-30')).toEqual({ quantity: 6, dated: 6, hasUndated: false, deliveries: [november] })
    expect(deliveryOffer(item(), '')).toEqual({ quantity: 10, dated: 10, hasUndated: false, deliveries: [november, december] })
  })

  it('includes a delivery of the chosen day itself', () => {
    expect(deliveryOffer(item(), '2026-11-28').quantity).toBe(6)
    expect(deliveryOffer(item(), '2026-11-27').quantity).toBe(0)
  })

  it('offers nothing up to 30 November and 4 up to 31 December once 6 are billed', () => {
    expect(deliveryOffer(item(6), '2026-11-30')).toEqual({ quantity: 0, dated: 0, hasUndated: false, deliveries: [] })
    expect(deliveryOffer(item(6), '2026-12-31')).toEqual({ quantity: 4, dated: 4, hasUndated: false, deliveries: [december] })
  })

  it('keeps the day of a delivery that another bill took only in part', () => {
    expect(deliveryOffer(item(2), '2026-12-31')).toMatchObject({ quantity: 8, deliveries: [november, december] })
  })

  it('offers goods without a delivery day for any day, but not as dated goods; other bills use them up first', () => {
    expect(deliveryOffer(item(0, 13), '2026-11-01')).toEqual({ quantity: 3, dated: 0, hasUndated: true, deliveries: [] })
    expect(deliveryOffer(item(0, 13), '')).toMatchObject({ quantity: 13, dated: 10, hasUndated: true })
    expect(deliveryOffer(item(4, 13), '2026-11-30')).toMatchObject({ quantity: 5, dated: 5, hasUndated: false })
  })

  it('never offers more than is pending, whatever the receipts say', () => {
    const lessPending = { ...item(), quantityReceived: 3, quantityPending: 3 }
    expect(deliveryOffer(lessPending, '2026-12-31')).toMatchObject({ quantity: 3, dated: 3 })
    expect(deliveryOffer({ quantityPending: 0, quantityReceived: 0, deliveries: [] }, '')).toMatchObject({ quantity: 0, dated: 0 })
  })

  it('adds decimals without a rounding rest', () => {
    const oil = {
      quantityReceived: 0.3,
      quantityBilledElsewhere: 0,
      quantityPending: 0.3,
      deliveries: [
        { ...november, quantity: 0.1 },
        { ...december, quantity: 0.2 },
      ],
    }
    expect(deliveryOffer(oil, '2026-12-31').quantity).toBe(0.3)
  })
})
