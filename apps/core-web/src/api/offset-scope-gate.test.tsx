import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deCommon from '../../../../locales/de/common.json'
import { fetchWithAuth } from '@/api/client'
import { handshakeScopeContext, resetScopeContextClientForTests } from '@/auth/scope-context-client'
import { scopedOffsetTableProps, useOffsetScopeGate } from './offset-scope-gate'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)

describe('useOffsetScopeGate handshake failure', () => {
  beforeEach(() => {
    resetScopeContextClientForTests()
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('turns the waiting skeleton into an error with retry when the handshake fails', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(
      async () => ({ ok: false, status: 503, json: async () => ({}) }) as Response,
    )
    const { result } = renderHook(() => useOffsetScopeGate(['invoices']), { wrapper })
    const query = { isLoading: false, isPending: true, isError: false, refetch: vi.fn() }
    expect(scopedOffsetTableProps(query, result.current, 1).isLoading).toBe(true)

    await act(async () => {
      const pending = handshakeScopeContext()
      await vi.advanceTimersByTimeAsync(5000)
      await pending
    })

    const props = scopedOffsetTableProps(query, result.current, 1)
    expect(props.isLoading).toBe(false)
    expect(props.isError).toBe(true)
    expect(props.onRetry).toBeTypeOf('function')
    expect(props.fetchErrorMessage).toBe(deCommon.dataTable.loading.scopeFailed)

    const callsBefore = vi.mocked(fetchWithAuth).mock.calls.length
    await act(async () => {
      props.onRetry?.()
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(vi.mocked(fetchWithAuth).mock.calls.length).toBeGreaterThan(callsBefore)
  })
})
