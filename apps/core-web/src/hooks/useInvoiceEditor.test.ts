import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Customer } from '../api/types'
import { invoiceEditorLineDiscount, useInvoiceEditor } from './useInvoiceEditor'

function validEditor() {
  const hook = renderHook(() => useInvoiceEditor())
  act(() => {
    hook.result.current.setCustomer({ id: 'c1' } as unknown as Customer)
    hook.result.current.addItem()
  })
  act(() => hook.result.current.updateItem(0, { description: 'Ölwechsel' }))
  return hook
}

describe('useInvoiceEditor dates', () => {
  it('is valid with customer, items and both dates', () => {
    expect(validEditor().result.current.isValid).toBe(true)
  })

  it('is invalid while the invoice date is cleared', () => {
    const hook = validEditor()
    act(() => hook.result.current.setDate(null))
    expect(hook.result.current.isValid).toBe(false)
  })

  it('is invalid while the due date is cleared', () => {
    const hook = validEditor()
    act(() => hook.result.current.setDueDate(null))
    expect(hook.result.current.isValid).toBe(false)
  })
})

describe('useInvoiceEditor due date', () => {
  it('is invalid while the due date is before the invoice date', () => {
    const hook = validEditor()
    act(() => hook.result.current.setDate(new Date(2026, 11, 14)))
    act(() => hook.result.current.setDueDate(new Date(2026, 11, 1)))
    expect(hook.result.current.isValid).toBe(false)
  })

  it('follows the invoice date by 14 days until it was set by hand', () => {
    const hook = validEditor()
    act(() => hook.result.current.setDate(new Date(2026, 11, 1)))
    expect(hook.result.current.dueDate).toEqual(new Date(2026, 11, 15))
    expect(hook.result.current.dueDateManual).toBe(false)
    act(() => hook.result.current.setDueDate(new Date(2026, 11, 20)))
    act(() => hook.result.current.setDate(new Date(2026, 11, 2)))
    expect(hook.result.current.dueDate).toEqual(new Date(2026, 11, 20))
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
    expect(invoiceEditorLineDiscount(hook.result.current.items[0])).toBe(10)
    expect(hook.result.current.totals.subtotal).toBe(90)
  })

  it('keeps the discount when only the quantity changes', () => {
    const hook = discounted()
    act(() => hook.result.current.updateItem(0, { quantity: 4 }))
    expect(hook.result.current.totals.subtotal).toBe(180)
  })

  it('drops the discount of a free line once it is renamed', () => {
    const hook = discounted()
    act(() => hook.result.current.updateItem(0, { description: 'Anderer Name' }))
    expect(hook.result.current.items[0].line_discount_value).toBeNull()
    expect(hook.result.current.totals.subtotal).toBe(100)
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
