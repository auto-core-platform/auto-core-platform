import { describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import { hasUnplacedDiscount, unsavedDiscountUpdates } from './checkout-discount-save'
import { sharedTaskPercent } from '../components/shared-task-discount'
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
