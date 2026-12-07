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
  it('WHEN nothing was ever stored THEN seeding puts the defaults in and stores them', () => {
    const { result } = renderHook(() => useDashboardWidgets(), { wrapper })
    expect(result.current.neverConfigured).toBe(true)
    expect(window.localStorage.getItem(KEY)).toBeNull()
    act(() => result.current.seedWidgets([input]))
    expect(result.current.widgets).toHaveLength(1)
    expect(result.current.neverConfigured).toBe(false)
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? '[]')).toHaveLength(1)
  })

  it('WHEN the user removed every widget THEN the empty list stays and is not seeded again', () => {
    const { result, rerender } = renderHook(() => useDashboardWidgets(), { wrapper })
    act(() => result.current.seedWidgets([input]))
    act(() => result.current.removeWidget(result.current.widgets[0].id))
    rerender()
    expect(result.current.widgets).toEqual([])
    expect(window.localStorage.getItem(KEY)).toBe('[]')
    const second = renderHook(() => useDashboardWidgets(), { wrapper })
    expect(second.result.current.neverConfigured).toBe(false)
  })

  it('WHEN the user already has widgets THEN seeding changes nothing', () => {
    window.localStorage.setItem(KEY, JSON.stringify([{ ...input, id: 'a', createdAt: '2026-01-01T00:00:00Z' }]))
    const { result } = renderHook(() => useDashboardWidgets(), { wrapper })
    act(() => result.current.seedWidgets([input, input]))
    expect(result.current.widgets).toHaveLength(1)
  })
})
