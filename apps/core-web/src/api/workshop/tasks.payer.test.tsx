import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { invoiceKeys } from '../sales'
import { warrantyPayerOptionsKey } from '../warranty-payer-options'
import { useUpdateWorkshopTask } from './tasks'

vi.mock('../client', () => ({
  fetchWithAuth: vi.fn(async () => ({ ok: true, json: async () => ({ id: 'wo-1', tasks: [] }) })),
}))

describe('useUpdateWorkshopTask and the payer (AUT-4587)', () => {
  afterEach(() => vi.clearAllMocks())

  it.each([
    ['the cost bearer', { costBearer: 'GOODWILL' as const }],
    ['the payer', { payerCustomerId: 'ins' }],
    ['back to the proposal', { payerCustomerId: null }],
  ])('WHEN %s changes THEN payer options and the amounts per cost bearer are reloaded', async (_name, change) => {
    const client = new QueryClient()
    const options = warrantyPayerOptionsKey('wo-1')
    const amounts = invoiceKeys.orderCostBearers('wo-1', 'sig')
    const otherOrder = warrantyPayerOptionsKey('wo-2')
    for (const key of [options, amounts, otherOrder]) client.setQueryData(key, {})
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useUpdateWorkshopTask(), { wrapper })

    await act(() => result.current.mutateAsync({ orderId: 'wo-1', taskId: 'task-1', ...change }))

    expect(client.getQueryState(options)?.isInvalidated).toBe(true)
    expect(client.getQueryState(amounts)?.isInvalidated).toBe(true)
    expect(client.getQueryState(otherOrder)?.isInvalidated).toBe(false)
  })
})
