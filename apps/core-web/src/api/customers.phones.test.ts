import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from './client'
import { consentPreferencesKey } from './customer-consent-keys'
import { customerKeys, useUpdateCustomer } from './customers'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const STORED = [{ phone: '0664 1', kind: null, note: null }]
const NEXT = [{ phone: '0316 2', kind: 'WORK' as const, note: null }, ...STORED]

describe('useUpdateCustomer with a phone list (AUT-4905)', () => {
  it('sends only the list with the seen one, waits for the server and reads the consents again', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    client.setQueryData(customerKeys.detail('c1'), { id: 'c1', phone: '0664 1', phone_numbers: STORED })
    client.setQueryData(consentPreferencesKey('c1'), {})
    const shownDuringSave: unknown[] = []
    vi.mocked(fetchWithAuth).mockImplementation(async () => {
      shownDuringSave.push(client.getQueryData(customerKeys.detail('c1')))
      return new Response('{}', { status: 200 })
    })
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children)
    const { result } = renderHook(() => useUpdateCustomer(), { wrapper })

    await result.current.mutateAsync({ id: 'c1', data: { phone_numbers: NEXT }, seen: { phone_numbers: STORED } })

    const [url, init] = vi.mocked(fetchWithAuth).mock.calls[0]
    expect(url).toBe('/api/customers/c1')
    expect(JSON.parse(String(init?.body))).toEqual({ phone_numbers: NEXT, expected_values: { phone_numbers: STORED } })
    expect(shownDuringSave).toEqual([{ id: 'c1', phone: '0664 1', phone_numbers: STORED }])
    expect(client.getQueryState(consentPreferencesKey('c1'))?.isInvalidated).toBe(true)
  })
})
