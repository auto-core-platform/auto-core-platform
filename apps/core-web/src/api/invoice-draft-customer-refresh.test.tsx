import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from './client'
import { useUpdateCustomer } from './customers'
import { invoiceKeys, useUpdateInvoice } from './sales'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const setup = () => {
  const queryClient = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return { queryClient, wrapper }
}

const answer = (body: object) =>
  vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))

describe('invoice draft after a customer change (AUT-3329)', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([{ vat_id: 'ATU12345678' }, { address_street: 'Hauptplatz 1' }])(
    'drops the cached draft so it is read again: %o',
    async (data) => {
      const { queryClient, wrapper } = setup()
      queryClient.setQueryData(invoiceKeys.detail('inv-1'), { id: 'inv-1' })
      answer({ id: 'cust-1', ...data })
      const { result } = renderHook(() => useUpdateCustomer(), { wrapper })

      await act(() => result.current.mutateAsync({ id: 'cust-1', data }))

      expect(queryClient.getQueryData(invoiceKeys.detail('inv-1'))).toBeUndefined()
    },
  )

  it('keeps the UID threshold when a draft save answers without it', async () => {
    const { queryClient, wrapper } = setup()
    queryClient.setQueryData(invoiceKeys.detail('inv-1'), { id: 'inv-1', recipient_uid_threshold_gross: '10000.00' })
    answer({ id: 'inv-1', total_gross: '10800.00' })
    const { result } = renderHook(() => useUpdateInvoice(), { wrapper })

    await act(() => result.current.mutateAsync({ id: 'inv-1', payload: { customerId: 'cust-1', items: [] } }))

    expect(queryClient.getQueryData(invoiceKeys.detail('inv-1'))).toMatchObject({
      recipient_uid_threshold_gross: '10000.00',
      total_gross: '10800.00',
    })
  })
})
