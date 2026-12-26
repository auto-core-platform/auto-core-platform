import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { buildApiLineItemsPayload } from '@/pages/workshop/hooks/useWorkshopTaskLineItems'
import { LineDiscountField, parseDiscountPercent } from './LineDiscountField'
import { sumLineItems } from './task-line-item-edits'

const part = {
  id: 'li-1',
  type: 'PART' as const,
  itemNo: 'F-1',
  description: 'Filter',
  qty: 2,
  unitPrice: 50,
  catalogItemId: 'part-1',
  priceSource: 'GROUP_RULE' as const,
  lineDiscountPercent: 10,
}

describe('workshop part line price and discount', () => {
  afterEach(cleanup)

  it('saves a typed discount with a decimal comma and reverts an impossible one', () => {
    const onCommit = vi.fn()
    render(<LineDiscountField value={10} lineName="Filter" onCommit={onCommit} />)
    const input = screen.getByRole('textbox')

    fireEvent.change(input, { target: { value: '150' } })
    fireEvent.blur(input)
    expect(onCommit).not.toHaveBeenCalled()
    expect(input).toHaveValue('10')

    fireEvent.change(input, { target: { value: '12,5' } })
    fireEvent.blur(input)
    expect(onCommit).toHaveBeenCalledWith(12.5)
  })

  it('reads an empty field as no discount', () => {
    expect(parseDiscountPercent(' ')).toBe(0)
    expect(parseDiscountPercent('abc')).toBeNull()
  })

  it('asks the server to price a new part line and counts the discount in the subtotal', () => {
    expect(buildApiLineItemsPayload([part])).toEqual([
      expect.objectContaining({ priceSource: 'GROUP_RULE', lineDiscountPercent: 10, catalogItemId: 'part-1' }),
    ])
    expect(sumLineItems([part], 'PART')).toBe(90)
  })

  it('sends no price source for a stored line', () => {
    const [payload] = buildApiLineItemsPayload([{ ...part, id: '3f0a' }])

    expect(payload).not.toHaveProperty('priceSource')
  })
})
