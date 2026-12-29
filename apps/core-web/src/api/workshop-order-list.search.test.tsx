import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCursorList } from './cursor-list'
import { useWorkshopOrderListState } from './workshop-order-list'

vi.mock('./cursor-list', () => ({
  useCursorList: vi.fn(() => ({ rows: [], tableProps: { isError: false }, dataUpdatedAt: 0 })),
}))

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
}

function sentSearch(search: string) {
  renderHook(
    () => useWorkshopOrderListState({ page: 1, pageSize: 10, search, filters: [] }),
    { wrapper },
  )
  const [options] = vi.mocked(useCursorList).mock.lastCall!
  return options.params?.search
}

describe('workshop order list search length (AUT-4024)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('cuts a long paste to the 100 characters the API accepts', () => {
    expect(sentSearch('a'.repeat(3000))).toBe('a'.repeat(100))
  })

  it('sends a normal search unchanged', () => {
    expect(sentSearch('Wagner Audi')).toBe('Wagner Audi')
  })
})
