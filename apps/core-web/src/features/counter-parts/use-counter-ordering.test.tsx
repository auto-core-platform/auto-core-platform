import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useCounterOrdering } from './use-counter-ordering'

const refetch = vi.hoisted(() => vi.fn())
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/counter-parts', () => ({ useCounterDemand: () => ({ data: [], isLoading: false, refetch }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
registerGermanUiForTests()

const demand = [{ salesOrderId: 'so-1' }]

describe('useCounterOrdering after the order was confirmed (AUT-4741)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('WHEN the site has a demand THEN the supplier order opens', async () => {
    refetch.mockResolvedValue({ data: demand, isError: false })
    const { result } = renderHook(() => useCounterOrdering('so-1'))
    await act(() => result.current.openWithFreshDemand())
    expect(result.current.open).toBe(true)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each([
    ['is empty', { data: [], isError: false }],
    ['cannot be loaded', { data: demand, isError: true }],
  ])('WHEN the demand %s THEN it says that nothing was prepared', async (_name, answer) => {
    refetch.mockResolvedValue(answer)
    const { result } = renderHook(() => useCounterOrdering('so-1'))
    await act(() => result.current.openWithFreshDemand())
    expect(result.current.open).toBe(false)
    expect(toast.error).toHaveBeenCalledWith(deSales.counterParts.notPrepared)
  })
})
