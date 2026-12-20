import { describe, expect, it } from 'vitest'
import { isMechanicFindingAction, parseFindingPayload } from './ApprovalsTab.mechanicFinding'

describe('parseFindingPayload', () => {
  it('reads order, text and photo count from the stored payload', () => {
    expect(
      parseFindingPayload({ workshop_order_id: 'o1', finding: { text: 'Bremse', media: [{ id: 'm1' }] } }),
    ).toEqual({ orderId: 'o1', text: 'Bremse', mediaCount: 1, lines: [] })
  })

  it('tolerates empty or malformed payloads', () => {
    expect(parseFindingPayload(null)).toEqual({ orderId: null, text: null, mediaCount: 0, lines: [] })
    expect(parseFindingPayload({ finding: { text: '  ', media: 'x' } })).toEqual({ orderId: null, text: null, mediaCount: 0, lines: [] })
  })

  it('recognises only the mechanic finding action', () => {
    expect(isMechanicFindingAction('workshop_order.mechanic_finding')).toBe(true)
    expect(isMechanicFindingAction('workshop_order.add_line')).toBe(false)
  })
})
