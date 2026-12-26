import { describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import { hasUnplacedDiscount, unsavedDiscountUpdates } from './checkout-discount-save'
import { sharedTaskPercent } from '../components/shared-task-discount'
import { computeTaskLineDiscountOverrides } from './useWorkshopCheckout.logic'
import type { DiscountState } from './useWorkshopCalculations'

const rows = new Map([['t:l1', { lineItem: { id: 'l1' } }]])
const itemWith = (type: 'PERCENTAGE' | null, value: string | null) =>
  [{ id: 'i1', workshop_task_line_item_id: 'l1', line_discount_type: type, line_discount_value: value }] as unknown as Invoice['items']
const percent = (value: string): Record<string, DiscountState> => ({ 't:l1': { type: 'PERCENTAGE', value } })

describe('unsavedDiscountUpdates (AUT-4046)', () => {
  it('returns only discounts the draft does not store yet', () => {
    expect(unsavedDiscountUpdates(percent('10'), rows, itemWith(null, null))).toHaveLength(1)
    expect(unsavedDiscountUpdates(percent('10'), rows, itemWith('PERCENTAGE', '10.00'))).toEqual([])
    expect(unsavedDiscountUpdates(percent('5'), rows, itemWith('PERCENTAGE', '10'))).toHaveLength(1)
  })

  it.each(['', '0'])('removes a stored discount when the amount is "%s", and sends nothing without one', (value) => {
    expect(unsavedDiscountUpdates(percent(value), rows, itemWith('PERCENTAGE', '10'))).toEqual([
      { id: 'i1', discountType: null, discountValue: null },
    ])
    expect(unsavedDiscountUpdates(percent(value), rows, itemWith(null, null))).toEqual([])
  })
})

describe('typed discount amounts (AUT-4046)', () => {
  it.each([
    ['7,5', 7.5],
    ['7.5', 7.5],
    [' 7, ', 7],
  ])('reads "%s" as %d', (typed, amount) => {
    expect(unsavedDiscountUpdates(percent(typed), rows, itemWith('PERCENTAGE', '10'))).toEqual([
      { id: 'i1', discountType: 'PERCENTAGE', discountValue: amount },
    ])
    expect(hasUnplacedDiscount(percent(typed), rows, [])).toBe(true)
  })

  it.each(['abc', '7,5,0', '1.000,5'])('never removes a stored discount for unreadable "%s"', (typed) => {
    // The type without an amount is refused by the server, which shows the error.
    expect(unsavedDiscountUpdates(percent(typed), rows, itemWith('PERCENTAGE', '10'))).toEqual([
      { id: 'i1', discountType: 'PERCENTAGE', discountValue: null },
    ])
    expect(hasUnplacedDiscount(percent(typed), rows, [])).toBe(true)
  })

  it('shows a shared percentage typed with a comma', () => {
    const line = (value: string) => ({ discount: { type: 'PERCENTAGE' as const, value } })
    expect(sharedTaskPercent([line('7,5'), line('7.50')])).toBe('7,5')
  })
})

describe('hasUnplacedDiscount (AUT-4046)', () => {
  it('is true only for a real discount on a line no invoice holds', () => {
    expect(hasUnplacedDiscount(percent('10'), rows, [])).toBe(true)
    expect(hasUnplacedDiscount(percent(''), rows, [])).toBe(false)
    expect(hasUnplacedDiscount(percent('10'), rows, itemWith(null, null))).toBe(false)
    expect(hasUnplacedDiscount(percent('10'), new Map(), [])).toBe(false)
  })
})

describe('sharedTaskPercent (AUT-4046)', () => {
  const line = (type: DiscountState['type'], value: string) => ({ discount: { type, value } })

  it('shows the percentage only when every line of the task has it', () => {
    expect(sharedTaskPercent([line('PERCENTAGE', '10'), line('PERCENTAGE', '10.00')])).toBe('10')
    expect(sharedTaskPercent([line('PERCENTAGE', '10'), line(null, '')])).toBe('')
    expect(sharedTaskPercent([line('FLAT_AMOUNT', '10')])).toBe('')
    expect(sharedTaskPercent([])).toBe('')
  })
})

describe('task discount with a deduction line (AUT-4378)', () => {
  const taskRows = [
    { taskId: 't', rowKey: 't:labor', lineItem: { unitPrice: 200 } },
    { taskId: 't', rowKey: 't:deduction', lineItem: { unitPrice: -20 } },
  ]

  it('spreads the percentage over the normal line only and shows it again', () => {
    const next = computeTaskLineDiscountOverrides('t', '10', taskRows, {})
    expect(next).toEqual({ 't:labor': { type: 'PERCENTAGE', value: '10' } })
    expect(
      sharedTaskPercent([
        { discount: next['t:labor'], lineItem: taskRows[0].lineItem },
        { discount: { type: null, value: '' }, lineItem: taskRows[1].lineItem },
      ]),
    ).toBe('10')
  })
})

