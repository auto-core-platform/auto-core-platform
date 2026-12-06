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
