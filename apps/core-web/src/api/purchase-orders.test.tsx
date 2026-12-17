import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import {
  useAddPOItems,
  useCreatePO,
  useReceiveGoods,
  useUpdatePOItem,
  useDeletePOItem,
} from './purchase-orders'
import { fetchWithAuth } from './client'

vi.mock('./client', () => ({
  fetchWithAuth: vi.fn(),
}))

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function createWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
}

function createJsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as Response
}

describe('purchase orders api hooks', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('useAddPOItems', () => {
    it('sends wrapped items payload and returns updated PO', async () => {
      const mockUpdatedPO = { id: 'po-1', items: [] }
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(mockUpdatedPO),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)
      const { result } = renderHook(() => useAddPOItems(), { wrapper })

      const items = [
        {
          catalogItemId: 'cat-1',
          quantity: 2,
          unitCost: 15.5,
        },
      ]

      const response = await result.current.mutateAsync({
        orderId: 'po-1',
        items,
      })

      expect(response).toEqual(mockUpdatedPO)
      expect(fetchWithAuth).toHaveBeenCalledWith(
        '/api/purchase-orders/po-1/items',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        },
      )
    })

    it('surfaces translated fallback error message on failure', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(
          { message: 'Vendor Bosch does not support brand BMW' },
          false,
        ),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)
      const { result } = renderHook(() => useAddPOItems(), { wrapper })

      await expect(
        result.current.mutateAsync({
          orderId: 'po-1',
          items: [{ catalogItemId: 'cat-1', quantity: 1, unitCost: 10 }],
        }),
      ).rejects.toThrow('Positionen konnten nicht hinzugefügt werden')
    })
  })

  describe('useCreatePO', () => {
    it('surfaces translated fallback error message on failure', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse({ message: 'Vendor not found' }, false),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)
      const { result } = renderHook(() => useCreatePO(), { wrapper })

      await expect(
        result.current.mutateAsync({
          vendorId: 'v-1',
          items: [],
        }),
      ).rejects.toThrow('Bestellung konnte nicht erstellt werden')
    })
  })

  describe('useReceiveGoods', () => {
    it('surfaces translated fallback error message on failure', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(
          { message: 'Cannot receive more than ordered for item cat-1' },
          false,
        ),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)
      const { result } = renderHook(() => useReceiveGoods(), { wrapper })

      await expect(
        result.current.mutateAsync({
          orderId: 'po-1',
          items: [{ itemId: 'cat-1', quantity: 10 }],
        }),
      ).rejects.toThrow('Wareneingang konnte nicht gebucht werden')
    })
  })

  describe('numeric payloads (AUT-2690)', () => {
    const sentBody = () =>
      JSON.parse(
        (vi.mocked(fetchWithAuth).mock.calls.at(-1)?.[1] as { body: string }).body,
      ) as Record<string, unknown>

    it('sends quantity and unit cost as JSON numbers when creating an order', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(createJsonResponse({ id: 'po-1' }))
      const { result } = renderHook(() => useCreatePO(), {
        wrapper: createWrapper(createQueryClient()),
      })

      await result.current.mutateAsync({
        vendorId: 'v-1',
        items: [{ catalogItemId: 'cat-1', quantity: 2, unitCost: 12.5 }],
      })

      expect(sentBody().items).toEqual([{ catalogItemId: 'cat-1', quantity: 2, unitCost: 12.5 }])
    })

    it('sends the received quantity as a JSON number', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(createJsonResponse({ id: 'po-1' }))
      const { result } = renderHook(() => useReceiveGoods(), {
        wrapper: createWrapper(createQueryClient()),
      })

      await result.current.mutateAsync({
        orderId: 'po-1',
        items: [{ itemId: 'cat-1', quantity: 10 }],
      })

      expect(sentBody().items).toEqual([{ itemId: 'cat-1', quantity: 10 }])
    })
  })

  describe('useUpdatePOItem', () => {
    it('surfaces translated fallback error message on failure', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(
          { message: 'Cannot reduce quantity below 5 already received' },
          false,
        ),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)
      const { result } = renderHook(() => useUpdatePOItem(), { wrapper })

      await expect(
        result.current.mutateAsync({
          orderId: 'po-1',
          itemId: 'item-1',
          updates: { quantity: 2 },
        }),
      ).rejects.toThrow('Bestellposition konnte nicht aktualisiert werden')
    })
  })

  describe('useDeletePOItem', () => {
    it('surfaces translated fallback error message on failure', async () => {
      vi.mocked(fetchWithAuth).mockResolvedValue(
        createJsonResponse(
          { message: 'Cannot delete an item that has already been received' },
          false,
        ),
      )

      const queryClient = createQueryClient()
      const wrapper = createWrapper(queryClient)
      const { result } = renderHook(() => useDeletePOItem(), { wrapper })

      await expect(
        result.current.mutateAsync({
          orderId: 'po-1',
          itemId: 'item-1',
        }),
      ).rejects.toThrow(
        'Bestellposition konnte nicht gelöscht werden',
      )
    })
  })
})
