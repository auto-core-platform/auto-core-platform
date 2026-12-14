import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useVendorChangeConfirm } from './useVendorChangeConfirm'

describe('useVendorChangeConfirm (AUT-1549)', () => {
  it('applies a vendor change at once while the bill has no lines', () => {
    const apply = vi.fn()
    const { result } = renderHook(() => useVendorChangeConfirm('v1', 0, apply))

    act(() => result.current.handleVendorChange('v2'))

    expect(apply).toHaveBeenCalledWith('v2')
    expect(result.current.pendingVendorId).toBeNull()
  })

  it('asks first when lines would be cleared, then applies on confirm', () => {
    const apply = vi.fn()
    const { result } = renderHook(() => useVendorChangeConfirm('v1', 2, apply))

    act(() => result.current.handleVendorChange('v2'))
    expect(apply).not.toHaveBeenCalled()
    expect(result.current.pendingVendorId).toBe('v2')

    act(() => result.current.confirmVendorChange())
    expect(apply).toHaveBeenCalledWith('v2')
    expect(result.current.pendingVendorId).toBeNull()
  })

  it('keeps the vendor when the question is cancelled or the vendor is unchanged', () => {
    const apply = vi.fn()
    const { result } = renderHook(() => useVendorChangeConfirm('v1', 2, apply))

    act(() => result.current.handleVendorChange('v1'))
    act(() => result.current.handleVendorChange('v2'))
    act(() => result.current.cancelVendorChange())

    expect(apply).not.toHaveBeenCalled()
    expect(result.current.pendingVendorId).toBeNull()
  })
})
