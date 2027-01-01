import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import {
  inventoryKeys,
  isInventoryCursorSort,
  useAdjustInventoryStock,
  useInventory,
  useMoveInventoryStock,
  useReceiveInventoryStock,
  useReloadInventoryItem,
  useReverseInventoryTransaction,
  useUpdateInventoryItem,
} from './inventory'
import type { InventoryItem } from './types'
import { fetchWithAuth } from './client'
import { SCOPE_CONTEXT_HEADER } from '@/auth/scope-context-client'

vi.mock('./client', () => ({
  fetchWithAuth: vi.fn(),
}))

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

function createJsonResponse(body: unknown): Response {
  return { ok: true, json: async () => body } as Response
}

describe('inventory api hooks', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('sends the requested sort column and direction with the list query', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse({ data: [], meta: { total: 0, page: 2, pageSize: 10, pageCount: 0 } }),
    )

    const { result } = renderHook(
      () => useInventory({ page: 2, pageSize: 10, sortField: 'sku', sortDirection: 'desc' }),
      { wrapper: createWrapper() },
    )

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    const [url, init] = vi.mocked(fetchWithAuth).mock.calls[0]
    expect(url).toBe('/api/inventory?page=2&pageSize=10&sortField=sku&sortDirection=desc')
    // Regression: the offset read (unsupported-sort fallback) omitted the scope header the cursor reads send.
    expect(new Headers(init?.headers).get(SCOPE_CONTEXT_HEADER)).toBe('vitest-sc')
  })

  it('reads the item anew on reload, even while the cached one still counts as fresh (AUT-4435)', async () => {
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(createJsonResponse({ id: 'item-1', revision: 1 }))
      .mockResolvedValueOnce(createJsonResponse({ id: 'item-1', revision: 2 }))
    const { result } = renderHook(() => useReloadInventoryItem('item-1'), { wrapper: createWrapper() })

    await expect(result.current()).resolves.toMatchObject({ revision: 1 })
    await expect(result.current()).resolves.toMatchObject({ revision: 2 })
    expect(fetchWithAuth).toHaveBeenLastCalledWith('/api/inventory/item-1')
  })

  it('omits sort parameters when no sort is requested', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse({ data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } }),
    )

    const { result } = renderHook(() => useInventory({ page: 1, pageSize: 10 }), {
      wrapper: createWrapper(),
    })

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    expect(vi.mocked(fetchWithAuth).mock.calls[0][0]).toBe('/api/inventory?page=1&pageSize=10')
  })
})

describe('isInventoryCursorSort', () => {
  // Regression (AUT-890): the infinite list must only run on the sorts the API whitelists for cursors, else it answers
  // LIST_CURSOR_SORT_UNSUPPORTED. Unsorted lists use the server default (sku).
  it.each([
    [undefined, true],
    ['sku', true],
    ['name', true],
    ['price', true],
    ['status', false],
    ['warehouse_location', false],
  ])('sortField %s -> cursor mode %s', (sortField, expected) => {
    expect(isInventoryCursorSort(sortField)).toBe(expected)
  })
})

describe('inventory list row after a stock booking', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  const staleRow: InventoryItem = {
    id: 'item-1',
    sku: 'AF-1018-MER',
    name: 'Luftfilter',
    brand: 'Mercedes',
    price: 10,
    status: 'OUT_OF_STOCK',
    quantity_available: 0,
    unit: 'pcs',
    warehouse_location: '',
    default_location: null,
    revision: 1,
  }
  const otherRow: InventoryItem = { ...staleRow, id: 'item-2', sku: 'BP-1026-HEL' }
  const freshDetail = {
    ...staleRow,
    status: 'IN_STOCK',
    quantity_available: 2,
    unit: 'pcs',
    warehouse_location: 'Regal A, Fach 01',
    default_location: 'Regal A, Fach 02',
    revision: 2,
    cost_price: 4,
    cost_summary: { average_unit_cost: '4.0000', valued_quantity: '2.000', stock_value: '8.00', last_purchase: null },
    movement_summary: {
      last_issue: { acp: null, before_acp: '2021-03-14' },
      last_receipt: { acp: null, before_acp: null },
      first_receipt: { acp: null, before_acp: null },
      months: [],
    },
  }

  function setup() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const cursorKey = inventoryKeys.cursorList({ sortField: 'sku', sortDirection: 'asc' })
    queryClient.setQueryData(cursorKey, {
      pages: [{ data: [staleRow, otherRow], meta: { nextCursor: null, hasNextPage: false } }],
      pageParams: [undefined],
    })
    // Mounted-list behaviour: the cursor list is static and must not refetch on invalidation.
    queryClient.setQueryDefaults(cursorKey, { staleTime: 'static' })
    vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
      String(url) === '/api/inventory/item-1'
        ? ({ ok: true, status: 200, json: async () => freshDetail } as Response)
        : ({ ok: true, status: 201, json: async () => ({}) } as Response),
    )
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    return { queryClient, cursorKey, wrapper }
  }

  const bookings: Array<[string, () => { mutateAsync: () => Promise<unknown> }]> = [
    ['receive', () => bind(useReceiveInventoryStock('item-1'), { locationId: 'l1', quantity: 2 })],
    ['move', () => bind(useMoveInventoryStock('item-1'), { fromLocationId: 'l1', toLocationId: 'l2', quantity: 1, setAsDefault: true })],
    ['adjust', () => bind(useAdjustInventoryStock('item-1'), { locationId: 'l1', quantity: 1, reason: 'FOUND' })],
    ['reverse', () => bind(useReverseInventoryTransaction('item-1'), 'tx-1')],
    ['item edit', () => bind(useUpdateInventoryItem('item-1'), { sku: 'AF-1018-MER', name: 'Luftfilter', cost_price: 4, retail_price: 10 })],
  ]

  function bind<TVars>(mutation: { mutateAsync: (vars: TVars) => Promise<unknown> }, vars: TVars) {
    return { mutateAsync: () => mutation.mutateAsync(vars) }
  }

  it.each(bookings)('%s patches the row in the cursor list without a list refetch', async (_name, useHook) => {
    const { queryClient, cursorKey, wrapper } = setup()
    const { result } = renderHook(useHook, { wrapper })
    await act(async () => {
      await result.current.mutateAsync()
    })
    const data = queryClient.getQueryData<{ pages: Array<{ data: InventoryItem[] }> }>(cursorKey)
    const [row, other] = data!.pages[0].data
    expect(row).toMatchObject({
      status: 'IN_STOCK',
      quantity_available: 2,
      unit: 'pcs',
      warehouse_location: 'Regal A, Fach 01',
      default_location: 'Regal A, Fach 02',
    })
    expect(row).not.toHaveProperty('cost_price')
    expect(row).not.toHaveProperty('cost_summary')
    expect(row).not.toHaveProperty('movement_summary')
    expect(other).toEqual(otherRow)
    expect(vi.mocked(fetchWithAuth).mock.calls.some(([url]) => String(url).startsWith('/api/inventory?'))).toBe(false)
  })

  function seedList(queryClient: QueryClient, params: Parameters<typeof inventoryKeys.cursorList>[0], rows: InventoryItem[]) {
    const key = inventoryKeys.cursorList(params)
    queryClient.setQueryData(key, {
      pages: [{ data: rows, meta: { nextCursor: null, hasNextPage: false } }],
      pageParams: [undefined],
    })
    return key
  }

  async function receive(wrapper: ReturnType<typeof setup>['wrapper']) {
    const { result } = renderHook(() => useReceiveInventoryStock('item-1'), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({ locationId: 'l1', quantity: 2 })
    })
  }

  it('keeps a list that does not hold the row flagged outdated and untouched', async () => {
    const { queryClient, wrapper } = setup()
    const filteredKey = seedList(queryClient, { sortField: 'sku', sortDirection: 'asc', location: 'l2' }, [otherRow])
    await receive(wrapper)
    expect(queryClient.getQueryState(filteredKey)?.isInvalidated).toBe(true)
    expect(queryClient.getQueryData<{ pages: Array<{ data: InventoryItem[] }> }>(filteredKey)!.pages[0].data).toEqual([otherRow])
  })

  it('keeps a Lagerort-filtered list flagged outdated even when it holds the row', async () => {
    const { queryClient, wrapper } = setup()
    const filteredKey = seedList(queryClient, { sortField: 'sku', sortDirection: 'asc', location: 'l1' }, [staleRow])
    await receive(wrapper)
    const data = queryClient.getQueryData<{ pages: Array<{ data: InventoryItem[] }> }>(filteredKey)
    expect(data!.pages[0].data[0].status).toBe('IN_STOCK')
    expect(queryClient.getQueryState(filteredKey)?.isInvalidated).toBe(true)
  })

  it('clears the outdated flag of the unfiltered list that holds the row, and keeps one that was already outdated', async () => {
    const { queryClient, cursorKey, wrapper } = setup()
    await receive(wrapper)
    expect(queryClient.getQueryState(cursorKey)?.isInvalidated).toBe(false)

    const { queryClient: client2, cursorKey: key2, wrapper: wrapper2 } = setup()
    await client2.invalidateQueries({ queryKey: key2, refetchType: 'none' })
    await receive(wrapper2)
    expect(client2.getQueryState(key2)?.isInvalidated).toBe(true)
  })

  it('keeps a sorted list flagged outdated after an item edit', async () => {
    const { queryClient, cursorKey, wrapper } = setup()
    const { result } = renderHook(() => useUpdateInventoryItem('item-1'), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({ sku: 'AF-1018-MER', name: 'Luftfilter neu', cost_price: 4, retail_price: 10 })
    })
    expect(queryClient.getQueryState(cursorKey)?.isInvalidated).toBe(true)
  })

  it('keeps the row and flags the list outdated when the item read fails', async () => {
    const { queryClient, cursorKey, wrapper } = setup()
    vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
      String(url) === '/api/inventory/item-1'
        ? ({ ok: false, status: 500, json: async () => ({}) } as Response)
        : ({ ok: true, status: 201, json: async () => ({}) } as Response),
    )
    const { result } = renderHook(() => useReceiveInventoryStock('item-1'), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({ locationId: 'l1', quantity: 2 })
    })
    const data = queryClient.getQueryData<{ pages: Array<{ data: InventoryItem[] }> }>(cursorKey)
    expect(data!.pages[0].data[0]).toEqual(staleRow)
    expect(queryClient.getQueryState(cursorKey)?.isInvalidated).toBe(true)
  })
})
