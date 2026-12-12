import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { useRemoveInvoiceLineWithUndo } from './useRemoveInvoiceLineWithUndo'

const toastSuccessWithUndo = vi.fn()
vi.mock('@/lib/toast-actions', () => ({
  toastSuccessWithUndo: (...args: unknown[]) => toastSuccessWithUndo(...args),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const line = (tempId: string): InvoiceEditorItem =>
  ({ tempId, description: tempId, quantity: 1, unit_price: 1, tax_rate: 20, catalog_item_id: `cat-${tempId}` }) as InvoiceEditorItem

describe('useRemoveInvoiceLineWithUndo', () => {
  beforeEach(() => toastSuccessWithUndo.mockReset())

  it('removes the line and the toast action restores it at the same index', () => {
    const items = [line('a'), line('b')]
    const removeItem = vi.fn()
    const restoreItem = vi.fn()
    const { result } = renderHook(() => useRemoveInvoiceLineWithUndo({ items, removeItem, restoreItem }))
    act(() => result.current(1))
    expect(removeItem).toHaveBeenCalledWith(1)
    expect(toastSuccessWithUndo.mock.calls[0][0]).toBe('invoiceEditor.lineItemsTable.lineRemoved')
    toastSuccessWithUndo.mock.calls[0][2]()
    expect(restoreItem).toHaveBeenCalledWith(items[1], 1)
  })

  it('never removes the last line', () => {
    const removeItem = vi.fn()
    const { result } = renderHook(() => useRemoveInvoiceLineWithUndo({ items: [line('a')], removeItem, restoreItem: vi.fn() }))
    act(() => result.current(0))
    expect(removeItem).not.toHaveBeenCalled()
    expect(toastSuccessWithUndo).not.toHaveBeenCalled()
  })
})
