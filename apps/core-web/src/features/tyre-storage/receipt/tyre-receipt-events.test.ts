import { describe, expect, it } from 'vitest'
import { showsTimelineReceiptActions } from './tyre-receipt-events'

describe('showsTimelineReceiptActions', () => {
  const checkIn = { id: 'e1', eventType: 'CHECK_IN' } as const
  it('hides the newest receipt in the timeline while the card shows it', () => {
    expect(showsTimelineReceiptActions(checkIn, 'e1', true)).toBe(false)
  })
  it('keeps older receipts and the newest one when no card is shown', () => {
    expect(showsTimelineReceiptActions(checkIn, 'e2', true)).toBe(true)
    expect(showsTimelineReceiptActions(checkIn, 'e1', false)).toBe(true)
  })
  it('never shows actions for non-receipt events', () => {
    expect(showsTimelineReceiptActions({ id: 'e3', eventType: 'CHECK_OUT' }, 'e1', true)).toBe(false)
  })
})
