import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { usePresetReceipt } from './usePresetReceipt'
import type { BillLine } from '../types'

const line = { tempId: 'l1' } as BillLine

describe('usePresetReceipt (AUT-2431)', () => {
  it('applies the receipt once it is available', () => {
    const applyReceipt = vi.fn()
    const { rerender } = renderHook((props) => usePresetReceipt(props), {
      initialProps: { receiptId: 'po-1', isEdit: false, isAvailable: false, applyReceipt, lines: [] as BillLine[] },
    })
    expect(applyReceipt).not.toHaveBeenCalled()
    rerender({ receiptId: 'po-1', isEdit: false, isAvailable: true, applyReceipt, lines: [] })
    rerender({ receiptId: 'po-1', isEdit: false, isAvailable: true, applyReceipt, lines: [] })
    expect(applyReceipt).toHaveBeenCalledTimes(1)
    expect(applyReceipt).toHaveBeenCalledWith('po-1')
  })

  it.each([
    ['no receipt id', { receiptId: '', isEdit: false, lines: [] as BillLine[] }],
    ['an existing bill', { receiptId: 'po-1', isEdit: true, lines: [] as BillLine[] }],
    ['lines already present', { receiptId: 'po-1', isEdit: false, lines: [line] }],
  ])('does nothing for %s', (_label, props) => {
    const applyReceipt = vi.fn()
    renderHook(() => usePresetReceipt({ ...props, isAvailable: true, applyReceipt }))
    expect(applyReceipt).not.toHaveBeenCalled()
  })
})
