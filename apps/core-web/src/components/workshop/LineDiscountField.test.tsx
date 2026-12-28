import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { buildApiLineItemsPayload } from '@/pages/workshop/hooks/useWorkshopTaskLineItems'
import { parseDiscount } from './line-discount'
import { LineDiscountField } from './LineDiscountField'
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

  const renderField = (amount = 0) => {
    const onCommit = vi.fn()
    render(<LineDiscountField percent={10} amount={amount} lineAmount={100} lineName="Filter" onCommit={onCommit} />)
    return { onCommit, input: screen.getByRole('textbox') }
  }
  const type = (input: HTMLElement, value: string) => {
    fireEvent.change(input, { target: { value } })
    fireEvent.blur(input)
  }

  it('saves a typed percent with a decimal comma', () => {
    const { onCommit, input } = renderField()

    type(input, '12,5')

    expect(onCommit).toHaveBeenCalledWith({ lineDiscountPercent: 12.5, lineDiscountAmount: undefined })
  })

  it('WHEN more than 100 % is typed THEN it is refused with the limit', () => {
    const { onCommit, input } = renderField()

    type(input, '150')

    expect(onCommit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('100 %')
    expect(input).toHaveValue('10')
  })

  it('WHEN the type is switched to EUR THEN a typed amount is saved as amount', () => {
    const { onCommit, input } = renderField()

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'FLAT_AMOUNT' } })
    type(input, '32,39')

    expect(onCommit).toHaveBeenCalledWith({ lineDiscountAmount: 32.39, lineDiscountPercent: undefined })
  })

  it('WHEN a EUR discount above the line amount is typed THEN it is refused', () => {
    const { onCommit, input } = renderField(5)

    type(input, '100,01')

    expect(onCommit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('100,00')
  })

  it('reads an empty field as no discount and refuses text and a third decimal', () => {
    expect(parseDiscount(' ')).toBe(0)
    expect(parseDiscount('abc')).toBeNull()
    expect(parseDiscount('1,234')).toBeNull()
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
