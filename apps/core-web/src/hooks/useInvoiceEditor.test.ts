import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Customer } from '../api/types'
import { useInvoiceEditor } from './useInvoiceEditor'

function validEditor() {
  const hook = renderHook(() => useInvoiceEditor())
  act(() => {
    hook.result.current.setCustomer({ id: 'c1' } as unknown as Customer)
    hook.result.current.addItem()
  })
  act(() => hook.result.current.updateItem(0, { description: 'Ölwechsel' }))
  return hook
}

const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000)

describe('useInvoiceEditor due date', () => {
  it('starts empty and valid: the term counts from the issue day', () => {
    const { result } = validEditor()
    expect(result.current.dueDate).toBeNull()
    expect(result.current.dueDateManual).toBe(false)
    expect(result.current.isValid).toBe(true)
  })

  it('is invalid while a due date set by hand lies before today', () => {
    const hook = validEditor()
    act(() => hook.result.current.setDueDate(inDays(-1)))
    expect(hook.result.current.isValid).toBe(false)
    act(() => hook.result.current.setDueDate(inDays(0)))
    expect(hook.result.current.isValid).toBe(true)
    expect(hook.result.current.dueDateManual).toBe(true)
  })

  it('stays valid after a hand-set due date is cleared', () => {
    const hook = validEditor()
    act(() => hook.result.current.setDueDate(inDays(-1)))
    act(() => hook.result.current.setDueDate(null))
    expect(hook.result.current.isValid).toBe(true)
    expect(hook.result.current.dueDateManual).toBe(true)
  })
})

describe('useInvoiceEditor line discount', () => {
  const discounted = () => {
    const hook = validEditor()
    act(() => hook.result.current.updateItem(0, { quantity: 2, unit_price: 50, line_discount_type: 'PERCENTAGE', line_discount_value: 10 }))
    return hook
  }

  it('nets the stored line discount in the totals', () => {
    const hook = discounted()
    expect(hook.result.current.totals).toMatchObject({ subtotal: 90, discountTotal: 0, net: 90, taxTotal: 18, total: 108 })
    expect(hook.result.current.discountBase).toBe(90)
  })

  it('keeps the discount when only the quantity changes', () => {
    const hook = discounted()
    act(() => hook.result.current.updateItem(0, { quantity: 4 }))
    expect(hook.result.current.totals.subtotal).toBe(180)
  })

  it('keeps the discount of a free line while it is renamed (AUT-3341)', () => {
    const hook = discounted()
    act(() => hook.result.current.updateItem(0, { description: 'Anderer Name' }))
    expect(hook.result.current.items[0].line_discount_value).toBe(10)
    expect(hook.result.current.totals.subtotal).toBe(90)
  })

  it('takes the discount on the whole invoice off the net after the line discounts', () => {
    const hook = discounted()
    act(() => hook.result.current.setGlobalDiscount({ type: 'PERCENTAGE', value: 10 }))
    expect(hook.result.current.totals).toMatchObject({ subtotal: 90, discountTotal: 9, net: 81, taxTotal: 16.2, total: 97.2 })
    act(() => hook.result.current.setGlobalDiscount({ type: 'PERCENTAGE', value: '' }))
    expect(hook.result.current.totals).toMatchObject({ discountTotal: 0, total: 108 })
  })

  it.each([
    ['a line over 100 %', (e: ReturnType<typeof useInvoiceEditor>) => e.updateItem(0, { line_discount_value: 101 })],
    ['a line amount over the line', (e: ReturnType<typeof useInvoiceEditor>) => e.updateItem(0, { line_discount_type: 'FLAT_AMOUNT', line_discount_value: 100.01 })],
    ['an unreadable line discount', (e: ReturnType<typeof useInvoiceEditor>) => e.updateItem(0, { line_discount_value: Number.NaN })],
    ['an invoice amount over the sum', (e: ReturnType<typeof useInvoiceEditor>) => e.setGlobalDiscount({ type: 'FLAT_AMOUNT', value: 90.01 })],
    ['an invoice discount over 100 %', (e: ReturnType<typeof useInvoiceEditor>) => e.setGlobalDiscount({ type: 'PERCENTAGE', value: 101 })],
  ])('is invalid with %s', (_case, change) => {
    const hook = discounted()
    act(() => change(hook.result.current))
    expect(hook.result.current.isValid).toBe(false)
  })

  it('makes a group-priced line manual when only the discount type changes', () => {
    const hook = discounted()
    act(() => hook.result.current.updateItem(0, { unit_price: 100, quantity: 1 }))
    act(() => hook.result.current.updateItem(0, { price_source: 'GROUP_RULE' }))
    act(() => hook.result.current.updateItem(0, { line_discount_type: 'FLAT_AMOUNT', line_discount_value: 10 }))
    expect(hook.result.current.items[0].price_source).toBe('MANUAL')
  })

  it('refuses a percent discount on a deduction line', () => {
    const hook = discounted()
    act(() => hook.result.current.addItem())
    act(() => hook.result.current.updateItem(1, { description: 'Abzug', unit_price: -20 }))
    expect(hook.result.current.isValid).toBe(true)
    act(() => hook.result.current.updateItem(1, { line_discount_type: 'PERCENTAGE', line_discount_value: 10 }))
    expect(hook.result.current.isValid).toBe(false)
  })

  it('makes a group-priced line manual once its discount is changed', () => {
    const hook = discounted()
    act(() => hook.result.current.updateItem(0, { price_source: 'GROUP_RULE' }))
    act(() => hook.result.current.updateItem(0, { line_discount_type: 'PERCENTAGE', line_discount_value: 5 }))
    expect(hook.result.current.items[0]).toMatchObject({ price_source: 'MANUAL', line_discount_value: 5 })
  })
})

describe('useInvoiceEditor totals', () => {
  const withPrices = (...prices: number[]) => {
    const hook = validEditor()
    act(() => prices.slice(1).forEach(() => hook.result.current.addItem()))
    act(() => prices.forEach((unit_price, index) => hook.result.current.updateItem(index, { description: `Zeile ${index}`, unit_price })))
    return hook
  }

  it('WHEN the lines have two rates THEN the VAT is stated per rate, the lowest first', () => {
    const hook = withPrices(100, 50)
    act(() => hook.result.current.updateItem(1, { tax_rate: 10 }))
    expect(hook.result.current.totals).toEqual({ subtotal: 150, discountTotal: 0, net: 150, taxTotal: 25, taxes: [{ rate: 10, tax: 5 }, { rate: 20, tax: 20 }], total: 175 })
  })

  it('WHEN the lines cancel each other out THEN the total is 0 and the draft may be issued', () => {
    const hook = withPrices(276.78, 20.08, -296.86)
    expect(hook.result.current.totals).toMatchObject({ net: 0, taxTotal: 0, total: 0 })
    expect(hook.result.current.isValid).toBe(true)
    act(() => hook.result.current.updateItem(1, { unit_price: 20.07 }))
    expect(hook.result.current.isValid).toBe(false)
  })

  it('WHEN a line discount pushes the total below zero THEN the draft is invalid', () => {
    const hook = withPrices(100, -60)
    expect(hook.result.current.isValid).toBe(true)
    act(() => hook.result.current.updateItem(0, { line_discount_type: 'PERCENTAGE', line_discount_value: 50 }))
    expect(hook.result.current.isValid).toBe(false)
  })
})

describe('useInvoiceEditor restoreItem', () => {
  it('puts a removed catalog line back at its old position with all fields', () => {
    const hook = validEditor()
    act(() => hook.result.current.addItem())
    act(() => hook.result.current.updateItem(1, { description: 'Bremsscheibe', catalog_item_id: 'cat-1', unit_price: 40 }))
    const removed = hook.result.current.items[0]
    act(() => hook.result.current.removeItem(0))
    expect(hook.result.current.items).toHaveLength(1)
    act(() => hook.result.current.restoreItem(removed, 0))
    expect(hook.result.current.items.map((i) => i.description)).toEqual(['Ölwechsel', 'Bremsscheibe'])
    expect(hook.result.current.items[1].catalog_item_id).toBe('cat-1')
  })

  it('does not duplicate a line that is already present', () => {
    const hook = validEditor()
    const only = hook.result.current.items[0]
    act(() => hook.result.current.restoreItem(only, 0))
    expect(hook.result.current.items).toHaveLength(1)
  })
})

describe('useInvoiceEditor price agreed incl. VAT (AUT-3985)', () => {
    const line = { tempId: 'l1', description: 'Leihwagen', quantity: 7, unit_price: 29.17, gross_unit_price: 35, tax_rate: 20 }

    it.each([
        ['as stored', {}, 245],
        ['with another net price', { unit_price: 30 }, 252],
        ['renamed', { description: 'Leihwagen neu' }, 245.03],
    ])('totals the line %s like the server', (_case, updates, total) => {
        const { result } = renderHook(() => useInvoiceEditor())
        act(() => result.current.hydrateFromSnapshot({ customer: null, dueDate: null, supplyDate: null, supplyDateTo: null, items: [line] }))
        act(() => result.current.updateItem(0, updates))

        expect(result.current.totals.total).toBeCloseTo(total, 2)
    })
})

describe('useInvoiceEditor typed price (AUT-4354)', () => {
  const priced = (price_source: 'GROUP_RULE' | 'MANUAL') => {
    const hook = validEditor()
    act(() => hook.result.current.updateItem(0, { unit_price: 50, price_source, line_discount_type: 'PERCENTAGE', line_discount_value: 10 }))
    act(() => hook.result.current.updateItem(0, { unit_price: 40 }))
    return hook.result.current.items[0]
  }

  it('replaces the price group together with its discount', () => {
    expect(priced('GROUP_RULE')).toMatchObject({ price_source: 'MANUAL', line_discount_value: null })
  })

  // Each step is one keystroke of the price field, as its parsed value (AUT-4354).
  it.each([
    ['50,00 → 50,50', [50, 50, 50.5, 50.5], 50.5, null, 'MANUAL'],
    ['"50" typed over 50,00', [5, 50], 45, 10, 'GROUP_RULE'],
  ])('shows what the server stores after %s', (_typed, keystrokes, total, discount, source) => {
    const hook = validEditor()
    act(() => hook.result.current.updateItem(0, { unit_price: 50, price_source: 'GROUP_RULE', line_discount_type: 'PERCENTAGE', line_discount_value: 10 }))
    for (const unit_price of keystrokes) act(() => hook.result.current.updateItem(0, { unit_price }))

    expect(hook.result.current.totals.subtotal).toBeCloseTo(total)
    expect(hook.result.current.items[0]).toMatchObject({ line_discount_value: discount, price_source: source })
  })

  it('keeps a discount on a line that was manual already', () => {
    expect(priced('MANUAL')).toMatchObject({ unit_price: 40, line_discount_value: 10 })
  })
})
