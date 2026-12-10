import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { RequisitionOrderError, useOrderShortages, usePartsShortages } from './parts-requisitions'
import type { PartsRequisition, PartsShortage } from './types'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 422, json: async () => body }) as Response
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    {children}
  </QueryClientProvider>
)

const shortage = { workshopTaskLineItemId: 'line-1', shortageQuantity: '2.000' } as PartsShortage
const requisition = { id: 'req-1', lines: [{ workshopTaskLineItemId: 'line-1', reservationId: 'res-1' }] } as PartsRequisition
const input = { vehicleMakeBrandId: 7, vendorId: 'v-1', lines: [{ shortage, unitCost: 12.5 }] }

describe('parts requisition hooks', () => {
  afterEach(() => vi.clearAllMocks())

  it('loads the shortages', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({ data: [shortage] }))
    const { result } = renderHook(() => usePartsShortages(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([shortage]))
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/parts-requisitions/shortages')
  })

  it('raises the requisition, then orders its reservation slices from the vendor', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(json(requisition)).mockResolvedValueOnce(json({ id: 'po-1' }))
    const { result } = renderHook(() => useOrderShortages(), { wrapper })
    const order = await result.current.mutateAsync(input)

    expect(order).toEqual({ id: 'po-1' })
    const [first, second] = vi.mocked(fetchWithAuth).mock.calls
    expect(first?.[0]).toBe('/api/parts-requisitions')
    expect(JSON.parse(String(first?.[1]?.body))).toEqual({
      vehicleMakeBrandId: 7,
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 2 }],
    })
    expect(second?.[0]).toBe('/api/parts-requisitions/req-1/create-purchase-order')
    expect(JSON.parse(String(second?.[1]?.body))).toEqual({
      vendorId: 'v-1',
      items: [{ reservationId: 'res-1', unitCost: 12.5 }],
    })
  })

  it('hands back the requisition when the order fails and skips the sheet on retry', async () => {
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(json(requisition))
      .mockResolvedValueOnce(json({ message: 'nope' }, false))
    const { result } = renderHook(() => useOrderShortages(), { wrapper })
    const failure = await result.current.mutateAsync(input).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(RequisitionOrderError)
    expect((failure as RequisitionOrderError).requisition).toBe(requisition)

    vi.mocked(fetchWithAuth).mockClear().mockResolvedValueOnce(json({ id: 'po-2' }))
    await result.current.mutateAsync({
      vehicleMakeBrandId: 7,
      vendorId: 'v-1',
      pending: { requisition, unitCostByLine: (failure as RequisitionOrderError).unitCostByLine },
    })
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetchWithAuth).mock.calls[0] ?? []
    expect(url).toBe('/api/parts-requisitions/req-1/create-purchase-order')
    expect(JSON.parse(String(init?.body)).items).toEqual([{ reservationId: 'res-1', unitCost: 12.5 }])
  })

  it('keeps the shortages cached when only the order step failed, so the lines stay for the retry', async () => {
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(json(requisition))
      .mockResolvedValueOnce(json({ message: 'nope' }, false))
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useOrderShortages(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
    await result.current.mutateAsync(input).catch(() => undefined)
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['parts-requisitions', 'shortages'] })
  })

  it('does not order when the requisition cannot be raised', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(json({ message: 'nope' }, false))
    const { result } = renderHook(() => useOrderShortages(), { wrapper })
    await expect(result.current.mutateAsync(input)).rejects.toBeInstanceOf(Error)
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })
})
