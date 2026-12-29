import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useWorkshopOrderViewCounts } from '@/api/workshop-order-list'
import { fetchCursorListCount } from '@/api/cursor-list-fetch'
import { WORKSHOP_ORDER_QUICK_FILTERS } from '@/api/workshop-order-filters'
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

  it('scrolls the pressed view into the phone row, on load and on change', () => {
    const box = (left: number, width: number) => ({ left, right: left + width, width }) as DOMRect
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-toolbar-scroll')) return box(0, 300)
      return this.getAttribute('data-testid') === 'workshop-order-quick-filter-pickup' ? box(400, 100) : box(0, 100)
    })
    const tabs = (active: 'open' | 'pickup') => (
      <div data-toolbar-scroll>
        <WorkshopOrderQuickFilters active={active} counts={{}} onSelect={() => {}} t={t} />
      </div>
    )
    const { container, rerender } = render(tabs('pickup'))
    const row = container.querySelector('[data-toolbar-scroll]')!
    expect(row.scrollLeft).toBe(200)

    row.scrollLeft = 0
    rerender(tabs('open'))
    expect(row.scrollLeft).toBe(0)
    rerender(tabs('pickup'))
    expect(row.scrollLeft).toBe(200)
    rects.mockRestore()
  })

  it('leaves the row alone when the counts of the same view are reloaded', () => {
    const box = (left: number, width: number) => ({ left, right: left + width, width }) as DOMRect
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.hasAttribute('data-toolbar-scroll') ? box(0, 300) : box(400, 100)
    })
    const counted = (count: number) =>
      Object.fromEntries(Object.keys(labels).map((key) => [key, { count, isCapped: false }]))
    const tabs = (counts: ReturnType<typeof counted>) => (
      <div data-toolbar-scroll>
        <WorkshopOrderQuickFilters active="pickup" counts={counts} onSelect={() => {}} t={t} />
      </div>
    )
    const { container, rerender } = render(tabs(counted(5)))
    const row = container.querySelector('[data-toolbar-scroll]')!
    expect(row.scrollLeft).toBe(200)

    row.scrollLeft = 40
    rerender(tabs({}))
    rerender(tabs(counted(2)))
    expect(row.scrollLeft).toBe(40)
    rects.mockRestore()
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
    expect(paths).toHaveLength(WORKSHOP_ORDER_QUICK_FILTERS.length)
    expect(paths.every((path) => path.includes('search=Huber'))).toBe(true)
  })
})
