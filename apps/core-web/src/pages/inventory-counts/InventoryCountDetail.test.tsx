import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InventoryCount } from '@/api/inventory-counts'
import InventoryCountDetail from './InventoryCountDetail'

const detail = vi.hoisted(() => ({ data: undefined as unknown, error: null as Error | null, isLoading: false }))

vi.mock('@/api/inventory-counts', () => ({
  useInventoryCount: () => detail,
  useInventoryCountAction: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useRequestInventoryRecount: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReadInventoryCountStatus: () => vi.fn(),
  useIsCountLineImplausible: () => () => false,
  useWriteInventoryCountEntry: () => ({ mutateAsync: vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))) }),
}))
vi.mock('@/access/use-access', async () => {
  const { toAccess } = await vi.importActual<typeof import('@/access/access')>('@/access/access')
  const access = toAccess({ role: 'ADMIN', permissions: ['stock.count'] } as never)
  return { useAccess: () => access }
})
vi.mock('./InventoryCountHistory', () => ({ InventoryCountHistory: () => null }))
vi.mock('./InventoryCountProgress', () => ({ InventoryCountProgress: () => null }))
vi.mock('./InventoryCountFinish', () => ({ InventoryCountFinish: () => null }))
vi.mock('./InventoryCountLines', () => ({ InventoryCountLines: () => null }))
vi.mock('./InventoryCountCompleteDialog', () => ({ InventoryCountCompleteDialog: () => null }))
vi.mock('./InventoryCountCancelDialog', () => ({ InventoryCountCancelDialog: () => null }))
vi.mock('./InventoryCountPostDialog', () => ({ InventoryCountPostDialog: () => null }))
vi.mock('./InventoryCountPrintSheet', () => ({ InventoryCountPrintSheet: () => null }))
vi.mock('./InventoryCountAddLineControl', () => ({
  InventoryCountAddLineProvider: ({ children }: { children: React.ReactNode }) => children,
  InventoryCountAddLineButton: () => null,
  InventoryCountItemsWithoutStock: () => null,
}))

const count = {
  id: 'count-1',
  countNumber: 'IV-2026-0001',
  status: 'COUNTING',
  scope: 'SITE',
  effectiveDate: '2026-01-02',
  blindCount: false,
  lines: [],
  itemIds: [],
  finishedCounterIds: [],
} as unknown as InventoryCount

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/inventory-counts/count-1']}>
      <Routes>
        <Route path="/inventory-counts/:id" element={<InventoryCountDetail />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('InventoryCountDetail when a refetch fails (AUT-3167)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.localStorage.setItem(
      'acp:inventory-count-queue:anonymous:count-1',
      JSON.stringify([{ id: 'q1', lineId: 'line-1', sku: 'FILTER-01', locationCode: 'BIN-A1', quantity: 4, capturedAt: new Date().toISOString() }]),
    )
    detail.error = new TypeError('Failed to fetch')
  })

  it('keeps the cached count and its waiting quantity on screen', () => {
    detail.data = count
    renderPage()

    expect(screen.getByRole('heading', { name: 'IV-2026-0001' })).toBeInTheDocument()
    expect(screen.getByTestId('inventory-count-queue-item')).toHaveTextContent('FILTER-01 @ BIN-A1')
  })

  it('shows the empty state only without a count', () => {
    detail.data = undefined
    renderPage()

    expect(screen.queryByRole('heading', { name: 'IV-2026-0001' })).toBeNull()
    expect(screen.queryByTestId('inventory-count-queue-item')).toBeNull()
  })
})
