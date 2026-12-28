import { describe, expect, it } from 'vitest'

import { discountableNet, discountAllLines, type DiscountTask } from './discount-all-lines'
import { sumLineItems } from './task-line-item-edits'
import type { TaskLineItem } from './TaskLineItemEditor'

const line = (id: string, unitPrice: number, extra: Partial<TaskLineItem> = {}): TaskLineItem => ({
  id,
  type: 'PART',
  itemNo: id,
  description: id,
  qty: 1,
  unitPrice,
  ...extra,
})

const tasks: DiscountTask[] = [
  { id: 't1', lines: [line('a', 100, { taxRate: 20, priceSource: 'GROUP_RULE' }), line('b', 33.33, { taxRate: 10 })] },
  { id: 't2', lines: [line('c', 0.01), line('w', 500, { costBearer: 'WARRANTY' }), line('x', 9, { partExecutionStatus: 'CANCELLED' })] },
  { id: 't3', costBearer: 'INTERNAL', lines: [line('i', 80)] },
]

describe('discount on all lines (AUT-3889)', () => {
  it('splits a EUR discount by net over the lines the customer pays, to the cent', () => {
    const changed = discountAllLines(tasks, 'FLAT_AMOUNT', 10)

    const amounts = changed.flatMap((task) => task.items.map((item) => item.lineDiscountAmount ?? 0))
    expect(changed.map((task) => task.taskId)).toEqual(['t1', 't2'])
    expect(amounts).toEqual([7.5, 2.5, 0, 0, 0])
    expect(discountableNet(tasks)).toBe(133.34)
  })

  it('gives every such line the percent and makes a group-priced one manual', () => {
    const [first] = discountAllLines(tasks, 'PERCENTAGE', 10)

    expect(first!.items.map((item) => item.lineDiscountPercent)).toEqual([10, 10])
    expect(first!.items[0]!.priceSource).toBe('MANUAL')
    expect(sumLineItems(first!.items, 'PART')).toBe(120)
  })

  it('leaves warranty, cancelled, internal and deduction lines alone', () => {
    const only = discountAllLines([{ id: 't', lines: [line('d', -5, { type: 'FEE', deductionReason: 'x' })] }], 'PERCENTAGE', 10)

    expect(only).toEqual([])
    expect(discountAllLines(tasks, 'PERCENTAGE', 10).map((task) => task.taskId)).not.toContain('t3')
  })
})
