import { useState } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useInventoryListState } from '@/api/inventory-list'
import { fetchWithAuth } from '@/api/client'
import type { InventoryItem } from '@/api/types'
import { SETTLED_PENDING_ROW_MAX_MS } from '@/features/interaction/use-list-pending-create'
import { useInfiniteListRefresh } from '@/hooks/useInfiniteListRefresh'
import { useInventoryPendingCreate } from './useInventoryPendingCreate'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const response = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

const serverItem: InventoryItem = {
  id: 'srv-1',
  sku: 'UIA-INV-0002',
  name: 'Pending-Test',
  brand: '',
  price: 2,
  status: 'IN_STOCK',
  quantity_available: 0,
  unit: 'pcs',
  warehouse_location: '',
  revision: 1,
}

let listed: InventoryItem[]
let showCreatedInList: boolean
let loadDetail = false
let detailStatus = 200

/** The cursor list (default sort) with its create, rendered as plain rows: the DataTable virtualises in jsdom. */
function Harness({ refreshOverride }: { refreshOverride?: () => Promise<void> }) {
  const list = useInventoryListState({ page: 1, pageSize: 10, filters: [] } as never, {})
  const infinite = 'infinite' in list.tableProps ? list.tableProps.infinite?.queryKey : undefined
  const { refresh } = useInfiniteListRefresh(infinite)
  const [search, setSearch] = useState('')
  const pending = useInventoryPendingCreate(list.rows, list.dataUpdatedAt, refreshOverride ?? refresh, `${JSON.stringify(infinite)}|${search}`)
  return (
    <div>
      <button type="button" onClick={() => pending.submit({ sku: serverItem.sku, name: serverItem.name } as never)}>
        create
      </button>
      <button type="button" onClick={() => setSearch('brems')}>
        search
      </button>
      <button type="button" onClick={() => void refresh()}>
        reload
      </button>
      <ul>
        {pending.rows.map((row) => (
          <li key={row.id} data-pending={'__dataTablePending' in row ? 'true' : 'false'}>
            {row.sku || 'pending'}:{row.name}
          </li>
        ))}
      </ul>
    </div>
  )
}

function renderHarness(refreshOverride?: () => Promise<void>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Harness refreshOverride={refreshOverride} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  listed = []
  showCreatedInList = true
  loadDetail = false
  detailStatus = 200
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (init?.method === 'POST') {
      if (showCreatedInList) listed = [serverItem]
      return response(201, { id: serverItem.id })
    }
    if (path === `/api/inventory/${serverItem.id}` && detailStatus !== 200) return response(detailStatus, { message: 'x' })
    if (path === `/api/inventory/${serverItem.id}` && showCreatedInList === false && loadDetail) return response(200, { ...serverItem, cost_price: 1 })
    if (path.startsWith('/api/inventory/capped-count')) return response(200, { count: listed.length, capped: false })
    return response(200, { data: listed, meta: { hasNextPage: false, nextCursor: null } })
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.mocked(fetchWithAuth).mockReset()
})

async function startCreate() {
  renderHarness()
  await waitFor(() => expect(screen.getByRole('button', { name: 'create' })).toBeEnabled())
    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))).toContainEqual(expect.stringContaining('/api/inventory')))
  act(() => screen.getByRole('button', { name: 'create' }).click())
}

describe('inventory create in the cursor list (AUT-1462)', () => {
  it('replaces the placeholder with the server row after the create', async () => {
    await startCreate()
    await waitFor(() => expect(screen.getByText('UIA-INV-0002:Pending-Test')).toBeInTheDocument(), { timeout: 2000 })
    expect(screen.queryByText('pending:Pending-Test')).toBeNull()
    expect(document.querySelectorAll('li[data-pending="true"]')).toHaveLength(0)
  })

  it('drops a confirmed placeholder after the bound when the list is never reloaded', async () => {
    showCreatedInList = false
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderHarness(async () => undefined)
    await waitFor(() => expect(screen.getByRole('button', { name: 'create' })).toBeEnabled())
    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))).toContainEqual(expect.stringContaining('/api/inventory')))
    act(() => screen.getByRole('button', { name: 'create' }).click())
    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLED_PENDING_ROW_MAX_MS - 500)
    })
    expect(document.querySelectorAll('li[data-pending="true"]')).toHaveLength(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(document.querySelectorAll('li[data-pending="true"]')).toHaveLength(0)
  })

  it('keeps the created item as a real row on top when the list does not hold it (AUT-2289)', async () => {
    showCreatedInList = false
    loadDetail = true
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderHarness()
    await waitFor(() => expect(screen.getByRole('button', { name: 'create' })).toBeEnabled())
    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))).toContainEqual(expect.stringContaining('/api/inventory')))
    act(() => screen.getByRole('button', { name: 'create' }).click())
    await waitFor(() => expect(screen.getByText('UIA-INV-0002:Pending-Test')).toBeInTheDocument())
    expect(document.querySelectorAll('li[data-pending="true"]')).toHaveLength(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLED_PENDING_ROW_MAX_MS + 1000)
    })
    expect(screen.getByText('UIA-INV-0002:Pending-Test')).toBeInTheDocument()
  })

  it('shows the placeholder only for the bound when loading the created item fails (500)', async () => {
    showCreatedInList = false
    detailStatus = 500
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderHarness(async () => undefined)
    await waitFor(() => expect(screen.getByRole('button', { name: 'create' })).toBeEnabled())
    act(() => screen.getByRole('button', { name: 'create' }).click())
    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))).toContainEqual(`/api/inventory/${serverItem.id}`))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLED_PENDING_ROW_MAX_MS + 1000)
    })
    expect(document.querySelectorAll('li')).toHaveLength(0)
  })

  it('drops the pinned row once the list holds it and does not bring it back when the list drops it again', async () => {
    showCreatedInList = false
    loadDetail = true
    renderHarness()
    await waitFor(() => expect(screen.getByRole('button', { name: 'create' })).toBeEnabled())
    act(() => screen.getByRole('button', { name: 'create' }).click())
    await waitFor(() => expect(screen.getByText('UIA-INV-0002:Pending-Test')).toBeInTheDocument())
    listed = [serverItem]
    act(() => screen.getByRole('button', { name: 'reload' }).click())
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(1))
    listed = []
    act(() => screen.getByRole('button', { name: 'reload' }).click())
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(0))
    expect(screen.queryByText('UIA-INV-0002:Pending-Test')).toBeNull()
  })

  it('drops the pinned row when the list query changes (search, filter, sort)', async () => {
    showCreatedInList = false
    loadDetail = true
    renderHarness()
    await waitFor(() => expect(screen.getByRole('button', { name: 'create' })).toBeEnabled())
    act(() => screen.getByRole('button', { name: 'create' }).click())
    await waitFor(() => expect(screen.getByText('UIA-INV-0002:Pending-Test')).toBeInTheDocument())
    act(() => screen.getByRole('button', { name: 'search' }).click())
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(0))
  })
})
