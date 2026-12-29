import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { DiscountState, GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'
import { CheckoutDiscountInput } from './CheckoutDiscountInput'
import { discountLimit, gateInvalidDiscount, hasInvalidDiscount, hasInvalidEntry, validDiscounts } from './checkout-discount-errors'

registerGermanUiForTests()

afterEach(cleanup)

const line = (rowKey: string, discount: DiscountState, unitPrice = 500) => ({
  rowKey,
  discount,
  baseAmount: unitPrice,
  lineItem: { unitPrice },
})

const group = (...lines: ReturnType<typeof line>[]) =>
  ({ task: { id: 't1' }, lines }) as unknown as GroupedCheckoutTask

const percent = (value: string): DiscountState => ({ type: 'PERCENTAGE', value })

const renderField = (value: string, mode: DiscountState['type'] = 'PERCENTAGE', disabled = false) =>
  render(
    <CheckoutDiscountInput aria-label='Rabatt' value={value} mode={mode} lineAmount={500} disabled={disabled} onChange={vi.fn()} />,
  )

describe('discount field of the billing (AUT-4063)', () => {
  it.each(['', '0', '10', '10,5', '10.5', '100'])('WHEN "%s" is entered THEN the field shows no error', (value) => {
    renderField(value)

    expect(screen.getByRole('textbox', { name: 'Rabatt' })).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(['abc', '-5', '150', '10,555'])(
    'WHEN "%s" is entered THEN the field is invalid and names the range to screen readers',
    (value) => {
      renderField(value)

      const field = screen.getByRole('textbox', { name: 'Rabatt' })
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveAccessibleDescription('0 bis 100 %')
      expect(screen.getByRole('alert')).toHaveTextContent('0 bis 100 %')
    },
  )

  it('WHEN a EUR discount is above the line THEN the error names the line amount', () => {
    renderField('501', 'FLAT_AMOUNT')

    expect(screen.getByRole('textbox')).toHaveAccessibleDescription(/^0 bis €\s500,00$/)
  })

  it('WHEN the field is disabled THEN it shows no error', () => {
    renderField('150', 'PERCENTAGE', true)

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('checks a line without a discount type as a percentage', () => {
    expect(discountLimit(null, 'abc', 500)).toBe('100 %')
  })
})

describe('invalid discounts in the billing (AUT-4063)', () => {
  it('WHEN a line or task entry is invalid THEN the billing counts as invalid, unless it is locked', () => {
    expect(hasInvalidDiscount([group(line('a', percent('150')))], {}, false)).toBe(true)
    expect(hasInvalidDiscount([group(line('a', percent('')))], { t1: 'abc' }, false)).toBe(true)
    expect(hasInvalidDiscount([group(line('a', percent('150')))], {}, true)).toBe(false)
  })

  it('WHEN all entries are valid or belong to a deduction THEN nothing is blocked', () => {
    expect(hasInvalidDiscount([group(line('a', percent('10,5')))], { t1: '10,5' }, false)).toBe(false)
    expect(hasInvalidDiscount([group(line('a', percent('150'), -20))], { t1: '150' }, false)).toBe(false)
    expect(hasInvalidDiscount([], {}, false)).toBe(false)
  })

  it('WHEN one line entry is invalid THEN only the valid entries are stored', () => {
    const overrides = { a: percent('150'), b: percent('10,5') }

    expect(validDiscounts(overrides, [group(line('a', overrides.a), line('b', overrides.b))])).toEqual({ b: overrides.b })
    expect(hasInvalidEntry(overrides, [group(line('a', overrides.a), line('b', overrides.b))])).toBe(true)
    expect(hasInvalidEntry({ b: overrides.b }, [group(line('b', overrides.b))])).toBe(false)
  })

  it('WHEN a discount is invalid THEN creating and issuing are blocked with their reason', () => {
    const open = { canCreate: true, canIssue: true, issueBlocked: false }

    expect(gateInvalidDiscount(true, open)).toEqual({ canCreate: false, canIssue: false, issueBlocked: 'invalidDiscount' })
    expect(gateInvalidDiscount(false, open)).toBe(open)
  })
})
