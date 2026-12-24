import { describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'
import { isDraftStale } from './draft-stale'

const group = (lines: Array<{ id: string; qty: number; unitPrice: number; costBearer?: string }>, task: object = {}) =>
  [{ task, lines: lines.map((lineItem) => ({ lineItem })) }] as unknown as GroupedCheckoutTask[]
const draft = (items: Array<{ id: string; q: string; p: string }>, status = 'DRAFT') =>
  ({
    status,
    items: [
      { workshop_task_line_item_id: null, quantity: '1', unit_price: '5.00' },
      ...items.map((i) => ({ workshop_task_line_item_id: i.id, quantity: i.q, unit_price: i.p })),
    ],
  }) as unknown as Invoice

describe('isDraftStale', () => {
  it('is false for matching lines, ignoring lines without an order link', () => {
    expect(isDraftStale(group([{ id: 'a', qty: 2, unitPrice: 19.9 }]), draft([{ id: 'a', q: '2', p: '19.90' }]))).toBe(false)
  })
  it('is true when an order line was added, removed or changed', () => {
    const d = draft([{ id: 'a', q: '2', p: '19.90' }])
    expect(isDraftStale(group([{ id: 'a', qty: 2, unitPrice: 19.9 }, { id: 'b', qty: 1, unitPrice: 50 }]), d)).toBe(true)
    expect(isDraftStale(group([]), d)).toBe(true)
    expect(isDraftStale(group([{ id: 'a', qty: 3, unitPrice: 19.9 }]), d)).toBe(true)
    expect(isDraftStale(group([{ id: 'a', qty: 2, unitPrice: 25 }]), d)).toBe(true)
  })
  it('is true when a billed line was deleted and left its draft line without a link (AUT-4051)', () => {
    const d = draft([])
    const items = [{ ...d.items[0]!, is_shop_supplies: false }]
    expect(isDraftStale(group([]), { ...d, items })).toBe(true)
    expect(isDraftStale(group([]), { ...d, items: [{ ...items[0]!, is_shop_supplies: true }] })).toBe(false)
  })
  it('leaves orders with warranty, goodwill or internal lines to the server', () => {
    const fresh = draft([{ id: 'a', q: '2', p: '19.90' }])
    // The customer draft of a split order omits the warranty line and carries a goodwill share: not stale.
    expect(isDraftStale(group([{ id: 'a', qty: 2, unitPrice: 19.9 }, { id: 'w', qty: 1, unitPrice: 80, costBearer: 'WARRANTY' }]), fresh)).toBe(false)
    expect(isDraftStale(group([{ id: 'a', qty: 2, unitPrice: 19.9 }], { cost_bearer: 'GOODWILL' }), fresh)).toBe(false)
    expect(isDraftStale(group([{ id: 'a', qty: 4, unitPrice: 19.9 }]), { ...fresh, cost_bearer: 'GOODWILL' } as Invoice)).toBe(false)
  })
  it('is false without a draft', () => {
    expect(isDraftStale(group([{ id: 'a', qty: 1, unitPrice: 1 }]), draft([], 'ISSUED'))).toBe(false)
    expect(isDraftStale(group([]), undefined)).toBe(false)
  })
})
