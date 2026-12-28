import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { useRecordFollowUp } from './follow-up'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const record = async (input: Parameters<ReturnType<typeof useRecordFollowUp>['mutateAsync']>[0]) => {
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useRecordFollowUp(), { wrapper })
  await act(() => result.current.mutateAsync(input))
  return { invalidate, call: vi.mocked(fetchWithAuth).mock.calls[0] }
}

describe('useRecordFollowUp for vehicle notices (AUT-3676)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ data: [{ id: 'entry-1' }] })))
  })

  it('posts all notices of the call to the notice route and refreshes the open list', async () => {
    const { call, invalidate } = await record({
      subject_type: 'VEHICLE_NOTICE',
      subject_id: 'a',
      outcome: 'REACHED',
      also_subject_ids: ['b'],
    })

    expect(call[0]).toBe('/api/follow-ups/vehicle-notices')
    expect(JSON.parse(String(call[1]?.body))).toEqual({ notice_ids: ['a', 'b'], outcome: 'REACHED' })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['vehicle-notices'] })
  })
})
