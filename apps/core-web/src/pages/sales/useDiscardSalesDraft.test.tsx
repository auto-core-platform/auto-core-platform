import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { salesOrderKeys } from '@/api/sales-orders'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useDiscardSalesDraft } from './useDiscardSalesDraft'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

registerGermanUiForTests()

function renderDiscard(onDiscarded: () => void) {
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const view = renderHook(() => useDiscardSalesDraft(onDiscarded), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
  return { ...view, invalidate }
}

describe('useDiscardSalesDraft', () => {
  beforeEach(() => vi.clearAllMocks())

  it('deletes the draft, refreshes the orders and reports success', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 200 }))
    const onDiscarded = vi.fn()
    const { result, invalidate } = renderDiscard(onDiscarded)

    await act(() => result.current.discard({ id: 'inv-1' }))

    expect(fetchWithAuth).toHaveBeenCalledWith(expect.stringContaining('/invoices/inv-1'), { method: 'DELETE' })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: salesOrderKeys.all })
    expect(toast.success).toHaveBeenCalledWith(deSales.invoices.draft.discarded)
    expect(onDiscarded).toHaveBeenCalledTimes(1)
  })

  it('stays and shows the error when the server refuses', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 500 }))
    const onDiscarded = vi.fn()
    const { result } = renderDiscard(onDiscarded)

    await act(() => result.current.discard({ id: 'inv-1' }))

    expect(toast.error).toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(onDiscarded).not.toHaveBeenCalled()
  })
})
