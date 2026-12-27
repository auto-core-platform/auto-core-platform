import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { useRemoveInvoiceLineWithUndo } from './useRemoveInvoiceLineWithUndo'

const toastSuccessWithUndo = vi.fn()
const toastDismiss = vi.fn()
vi.mock('sonner', () => ({ toast: { dismiss: (...args: unknown[]) => toastDismiss(...args) } }))
vi.mock('@/lib/toast-actions', () => ({
  toastSuccessWithUndo: (...args: unknown[]) => toastSuccessWithUndo(...args),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const line = (tempId: string): InvoiceEditorItem =>
  ({ tempId, description: tempId, quantity: 1, unit_price: 1, tax_rate: 20, catalog_item_id: `cat-${tempId}` }) as InvoiceEditorItem

describe('useRemoveInvoiceLineWithUndo', () => {
  beforeEach(() => {
    toastSuccessWithUndo.mockReset()
    toastDismiss.mockReset()
  })

  it('removes the line and the toast action restores it at the same index', () => {
    const items = [line('a'), line('b')]
    const removeItem = vi.fn()
    const restoreItem = vi.fn()
    const { result } = renderHook(() => useRemoveInvoiceLineWithUndo({ items, removeItem, restoreItem }))
    act(() => result.current.removeItemWithUndo(1))
    expect(removeItem).toHaveBeenCalledWith(1)
    expect(toastSuccessWithUndo.mock.calls[0][0]).toBe('invoiceEditor.lineItemsTable.lineRemoved')
    toastSuccessWithUndo.mock.calls[0][2]()
    expect(restoreItem).toHaveBeenCalledWith(items[1], 1)
  })

  it('never removes the last line', () => {
    const removeItem = vi.fn()
    const { result } = renderHook(() => useRemoveInvoiceLineWithUndo({ items: [line('a')], removeItem, restoreItem: vi.fn() }))
    act(() => result.current.removeItemWithUndo(0))
    expect(removeItem).not.toHaveBeenCalled()
    expect(toastSuccessWithUndo).not.toHaveBeenCalled()
  })

  it('reports a pending undo until the toast closes, and counts a close only once', () => {
    const { result } = renderHook(() =>
      useRemoveInvoiceLineWithUndo({ items: [line('a'), line('b'), line('c')], removeItem: vi.fn(), restoreItem: vi.fn() }),
    )
    expect(result.current.hasPendingUndo).toBe(false)
    act(() => result.current.removeItemWithUndo(1))
    act(() => result.current.removeItemWithUndo(2))
    expect(result.current.hasPendingUndo).toBe(true)
    const [firstClose, secondClose] = toastSuccessWithUndo.mock.calls.map((call) => call[4] as () => void)
    act(() => {
      firstClose()
      firstClose()
    })
    expect(result.current.hasPendingUndo).toBe(true)
    act(() => secondClose())
    expect(result.current.hasPendingUndo).toBe(false)
  })

  it('ends the pending state when Undo is clicked, which sonner does not report as a close', () => {
    const items = [line('a'), line('b')]
    const restoreItem = vi.fn()
    const { result } = renderHook(() => useRemoveInvoiceLineWithUndo({ items, removeItem: vi.fn(), restoreItem }))
    act(() => result.current.removeItemWithUndo(1))
    expect(result.current.hasPendingUndo).toBe(true)
    act(() => toastSuccessWithUndo.mock.calls[0][2]())
    expect(restoreItem).toHaveBeenCalledWith(items[1], 1)
    expect(result.current.hasPendingUndo).toBe(false)
  })

  it('dismisses its open undo toasts when the page is left', () => {
    toastSuccessWithUndo.mockReturnValueOnce('toast-1')
    const { result, unmount } = renderHook(() =>
      useRemoveInvoiceLineWithUndo({ items: [line('a'), line('b')], removeItem: vi.fn(), restoreItem: vi.fn() }),
    )
    act(() => result.current.removeItemWithUndo(1))
    unmount()
    expect(toastDismiss).toHaveBeenCalledWith('toast-1')
  })

  it('ends every open undo option: toasts dismissed, nothing restored, nothing pending', () => {
    const restoreItem = vi.fn()
    toastSuccessWithUndo.mockReturnValue('toast-1')
    const { result } = renderHook(() =>
      useRemoveInvoiceLineWithUndo({ items: [line('a'), line('b')], removeItem: vi.fn(), restoreItem }),
    )
    act(() => result.current.removeItemWithUndo(1))
    act(() => result.current.endUndos())
    act(() => (toastSuccessWithUndo.mock.calls[0][2] as () => void)())

    expect(toastDismiss).toHaveBeenCalledWith('toast-1')
    expect(restoreItem).not.toHaveBeenCalled()
    expect(result.current.hasPendingUndo).toBe(false)
  })
})
