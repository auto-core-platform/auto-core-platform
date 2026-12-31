import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { partsShortageKeys, useOrderShortages, usePartsShortages } from './parts-requisitions'
import type { PartsShortage } from './types'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 422, json: async () => body }) as Response
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    {children}
  </QueryClientProvider>
)

const shortage = { workshopTaskLineItemId: 'line-1', shortageQuantity: '2.000' } as PartsShortage
const input = { vendorId: 'v-1', lines: [{ shortage, unitCost: 12.5 }] }

describe('parts requisition hooks', () => {
  afterEach(() => vi.clearAllMocks())

  it('loads the shortages', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({ data: [shortage] }))
    const { result } = renderHook(() => usePartsShortages(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([shortage]))
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/parts-requisitions/shortages')
  })

  it.each([
    ['always', 1],
    [undefined, 0],
  ] as const)('WHEN the list is already cached and refetchOnMount is %s THEN it is read again %i times (AUT-4406)', async (refetchOnMount, reads) => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({ data: [shortage] }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(partsShortageKeys.all, [])
    const { result } = renderHook(() => usePartsShortages(true, undefined, refetchOnMount), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
    await waitFor(() => expect(result.current.isFetching).toBe(false))
    expect(fetchWithAuth).toHaveBeenCalledTimes(reads)
    expect(result.current.data).toEqual(reads === 1 ? [shortage] : [])
  })

  it('raises and orders in one request carrying the vendor and the confirmed costs (AUT-2758)', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(json({ id: 'po-1' }))
    const { result } = renderHook(() => useOrderShortages(), { wrapper })
    const order = await result.current.mutateAsync(input)

    expect(order).toEqual({ id: 'po-1' })
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetchWithAuth).mock.calls[0] ?? []
    expect(url).toBe('/api/parts-requisitions/order')
    expect(JSON.parse(String(init?.body))).toEqual({
      vendorId: 'v-1',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 2, unitCost: 12.5 }],
    })
  })

  it('names the draft to extend (AUT-2781)', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(json({ id: 'po-1' }))
    const { result } = renderHook(() => useOrderShortages(), { wrapper })
    await result.current.mutateAsync({ ...input, purchaseOrderId: 'po-1' })

    const [, init] = vi.mocked(fetchWithAuth).mock.calls[0] ?? []
    expect(JSON.parse(String(init?.body))).toMatchObject({ purchaseOrderId: 'po-1' })
  })

  it('rejects with the server message and refetches the shortages, which stay listed server-side', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(json({ message: 'nope' }, false))
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useOrderShortages(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
    await expect(result.current.mutateAsync(input)).rejects.toBeInstanceOf(Error)
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['parts-requisitions', 'shortages'] }))
  })
})
