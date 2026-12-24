import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { DashboardWidgetsProvider, useDashboardWidgets } from './DashboardWidgetsProvider'
import type { DashboardWidget } from './types'

const KEY = 'acp:dashboard-widgets:user-1'
let queryClient: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <DashboardWidgetsProvider userKey="user-1">{children}</DashboardWidgetsProvider>
  </QueryClientProvider>
)
const input: Omit<DashboardWidget, 'id' | 'createdAt'> = {
  name: 'x',
  sourceKey: 'workshop-orders',
  sourceLabel: 'workshop-orders',
  href: '/workshop/orders',
  displayType: 'list',
  templateKey: 'workshopToday',
}

beforeEach(() => {
  window.localStorage.clear()
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

describe('DashboardWidgetsProvider persistence', () => {
  it('WHEN a widget is added THEN it is stored under the key of the user', async () => {
    const { result } = renderHook(() => useDashboardWidgets(), { wrapper })
    expect(result.current.storageKey).toBe(KEY)
    expect(result.current.widgets).toEqual([])
    act(() => result.current.addWidget(input))
    await waitFor(() => expect(result.current.widgets).toHaveLength(1))
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? '[]')).toHaveLength(1)
  })

  it('WHEN the user removed every widget THEN the empty list is stored', async () => {
    const { result } = renderHook(() => useDashboardWidgets(), { wrapper })
    act(() => result.current.addWidget(input))
    await waitFor(() => expect(result.current.widgets).toHaveLength(1))
    act(() => result.current.removeWidget(result.current.widgets[0].id))
    await waitFor(() => expect(result.current.widgets).toEqual([]))
    expect(window.localStorage.getItem(KEY)).toBe('[]')
  })

  it('WHEN the list is replaced without a tenant THEN the new list is stored on this device (AUT-2854)', async () => {
    const { result } = renderHook(() => useDashboardWidgets(), { wrapper })
    act(() => result.current.addWidget(input))
    await waitFor(() => expect(result.current.widgets).toHaveLength(1))

    await act(async () => {
      await expect(result.current.replaceWidgets([], false, 'failed')).resolves.toBe(true)
    })

    await waitFor(() => expect(result.current.widgets).toEqual([]))
    expect(window.localStorage.getItem(KEY)).toBe('[]')
  })
})
