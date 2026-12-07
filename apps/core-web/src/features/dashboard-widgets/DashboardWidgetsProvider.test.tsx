import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { DashboardWidgetsProvider, useDashboardWidgets } from './DashboardWidgetsProvider'
import type { DashboardWidget } from './types'

const KEY = 'acp:dashboard-widgets:user-1'
const wrapper = ({ children }: { children: ReactNode }) => (
  <DashboardWidgetsProvider userKey="user-1">{children}</DashboardWidgetsProvider>
)
const input: Omit<DashboardWidget, 'id' | 'createdAt'> = {
  name: 'x',
  sourceKey: 'workshop-orders',
  sourceLabel: 'workshop-orders',
  href: '/workshop/orders',
  displayType: 'list',
  templateKey: 'workshopToday',
}

beforeEach(() => window.localStorage.clear())

describe('DashboardWidgetsProvider role defaults', () => {
  it('WHEN nothing was ever stored THEN nothing is written until the first widget is added', () => {
    const { result } = renderHook(() => useDashboardWidgets(), { wrapper })
    expect(result.current.storageKey).toBe(KEY)
    expect(result.current.widgets).toEqual([])
    expect(window.localStorage.getItem(KEY)).toBeNull()
    act(() => result.current.addWidget(input))
    expect(result.current.widgets).toHaveLength(1)
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? '[]')).toHaveLength(1)
  })

  it('WHEN the user removed every widget THEN the empty list stays and is not seeded again', () => {
    const { result, rerender } = renderHook(() => useDashboardWidgets(), { wrapper })
    act(() => result.current.addWidget(input))
    act(() => result.current.removeWidget(result.current.widgets[0].id))
    rerender()
    expect(result.current.widgets).toEqual([])
    expect(window.localStorage.getItem(KEY)).toBe('[]')
  })
})
