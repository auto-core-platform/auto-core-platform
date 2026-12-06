import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useEstimateApprovalGate } from './useEstimateApprovalGate'

describe('useEstimateApprovalGate', () => {
  it('keeps the blocked step until the advisor decides, then repeats it with the reason', async () => {
    const resume = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() => useEstimateApprovalGate())
    expect(result.current.prompt).toBeNull()

    act(() => result.current.request({ estimateNumber: 'KV-2026-0004', resume }))
    expect(result.current.prompt?.estimateNumber).toBe('KV-2026-0004')

    await act(async () => {
      await result.current.proceed('Kunde mündlich einverstanden')
    })
    expect(resume).toHaveBeenCalledWith('Kunde mündlich einverstanden')
    expect(result.current.prompt).toBeNull()
    expect(result.current.busy).toBe(false)
  })

  it('drops the blocked step on cancel without repeating it', () => {
    const resume = vi.fn()
    const { result } = renderHook(() => useEstimateApprovalGate())

    act(() => result.current.request({ estimateNumber: 'KV-2026-0004', resume }))
    act(() => result.current.dismiss())

    expect(result.current.prompt).toBeNull()
    expect(resume).not.toHaveBeenCalled()
  })
})
