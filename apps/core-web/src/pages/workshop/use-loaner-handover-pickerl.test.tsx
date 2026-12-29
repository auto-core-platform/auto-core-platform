import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { loanerKeys } from '@/api/loaner-keys'
import { useLoanerHandOverPickerl } from './use-loaner-handover-pickerl'

vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  // The booking as the API knows it after the new sticker was recorded.
  fetchJsonWithAuth: vi.fn(async () => ({ loanerVehicle: { pickerl: { dueMonth: '2099-01', latestValidUntil: '2099-05-31' } } })),
}))

describe('useLoanerHandOverPickerl', () => {
  it('WHEN the dialog opens with a cached expired sticker THEN it refetches and lifts the block', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000 } } })
    queryClient.setQueryData(loanerKeys.booking('b1'), {
      loanerVehicle: { pickerl: { dueMonth: '2024-01', latestValidUntil: '2024-05-31' } },
    })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>

    const { result } = renderHook(() => useLoanerHandOverPickerl('b1', undefined, false), { wrapper })

    expect(result.current.state).toBe('blocked')
    await waitFor(() => expect(result.current.blockedReason).toBeNull())
  })
})
