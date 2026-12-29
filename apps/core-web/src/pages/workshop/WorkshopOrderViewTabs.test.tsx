import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useWorkshopOrderViewCounts } from '@/api/workshop-order-list'
import { fetchCursorListCount } from '@/api/cursor-list-fetch'
import { deWorkshop } from '@/test/de-workshop'
import { WorkshopOrderQuickFilters } from './WorkshopOrderQuickFilters'

const labels = deWorkshop.orders.list.quickFilters

vi.mock('@/api/cursor-list-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/cursor-list-fetch')>()),
  fetchCursorListCount: vi.fn(),
}))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'digest',
  useScopeContextReady: () => true,
}))

const t = ((key: string) => labels[key.split('.').at(-1) as keyof typeof labels] ?? key) as unknown as TFunction<'workshop'>

afterEach(cleanup)

describe('workshop order view tabs with counts (AUT-4033)', () => {
  it('shows each view with its count, "+" for a capped one and no number while unknown', () => {
    render(
      <WorkshopOrderQuickFilters
        active="open"
        counts={{ open: { count: 12, isCapped: false }, all: { count: 1000, isCapped: true } }}
        onSelect={() => {}}
        t={t}
      />,
    )
    expect(screen.getByTestId('workshop-order-quick-filter-open')).toHaveTextContent(`${labels.open} 12`)
    expect(screen.getByTestId('workshop-order-quick-filter-all')).toHaveTextContent(`${labels.all} 1.000+`)
    expect(screen.getByTestId('workshop-order-quick-filter-today').textContent).toBe(labels.today)
  })

  it('counts every view with the search and keeps the other numbers when one request fails', async () => {
    vi.mocked(fetchCursorListCount).mockImplementation(async (path: string) => {
      if (path.includes('readyForPickup')) throw new Error('offline')
      return { count: path.includes('statuses=COMPLETED') ? 3 : 7, isCapped: false, scopeContextDigest: 'digest' }
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(
      () => useWorkshopOrderViewCounts({ page: 1, pageSize: 10, search: 'Huber', filters: [{ field: 'status', value: 'ready' }] }),
      { wrapper },
    )

    await waitFor(() => expect(result.current.ready?.count).toBe(3))
    await waitFor(() => expect(result.current.all?.count).toBe(7))
    expect(result.current.pickup).toBeUndefined()
    const paths = vi.mocked(fetchCursorListCount).mock.calls.map(([path]) => String(path))
    expect(paths).toHaveLength(6)
    expect(paths.every((path) => path.includes('search=Huber'))).toBe(true)
  })
})
