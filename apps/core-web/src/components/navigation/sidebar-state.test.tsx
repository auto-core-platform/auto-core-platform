import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSidebarGroupOpen, useSidebarOpen } from './sidebar-state'

const COLLAPSED_KEY = 'acp:sidebar-collapsed'
const GROUPS_KEY = 'acp:sidebar-groups'

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
}

function setCoarsePointer(coarse: boolean) {
  vi.mocked(window.matchMedia).mockImplementation(
    (query) => ({ matches: coarse && query === '(pointer: coarse)', media: query }) as MediaQueryList,
  )
}

beforeEach(() => {
  setCoarsePointer(false)
  window.localStorage.clear()
  setViewportWidth(1280)
})

describe('useSidebarOpen', () => {
  it('starts expanded when nothing is stored', () => {
    const { result } = renderHook(() => useSidebarOpen())

    expect(result.current[0]).toBe(true)
  })

  it.each([768, 1023])('starts collapsed at %i px when nothing is stored', (width) => {
    setViewportWidth(width)

    const { result } = renderHook(() => useSidebarOpen())

    expect(result.current[0]).toBe(false)
  })

  it('starts expanded at 1024 px when nothing is stored', () => {
    setViewportWidth(1024)

    const { result } = renderHook(() => useSidebarOpen())

    expect(result.current[0]).toBe(true)
  })

  it('starts collapsed at 1024 px on a touch device when nothing is stored', () => {
    setViewportWidth(1024)
    setCoarsePointer(true)

    const { result } = renderHook(() => useSidebarOpen('/inventory'))

    expect(result.current[0]).toBe(false)
  })

  it('starts expanded at 1280 px on a touch device', () => {
    setCoarsePointer(true)

    const { result } = renderHook(() => useSidebarOpen('/inventory'))

    expect(result.current[0]).toBe(true)
  })

  it('keeps a stored expanded choice at 1024 px on a touch device', () => {
    setViewportWidth(1024)
    setCoarsePointer(true)
    window.localStorage.setItem(COLLAPSED_KEY, 'false')

    const { result } = renderHook(() => useSidebarOpen('/inventory'))

    expect(result.current[0]).toBe(true)
  })

  it('keeps an explicit expanded choice on a tablet', () => {
    setViewportWidth(768)
    window.localStorage.setItem(COLLAPSED_KEY, 'false')

    const { result } = renderHook(() => useSidebarOpen())

    expect(result.current[0]).toBe(true)
  })

  it('reads the collapsed value that the first release stored under the same key', () => {
    window.localStorage.setItem(COLLAPSED_KEY, 'true')

    const { result } = renderHook(() => useSidebarOpen())

    expect(result.current[0]).toBe(false)
  })

  it('stores a change under the same key and value format', () => {
    const { result } = renderHook(() => useSidebarOpen())

    act(() => result.current[1](false))

    expect(result.current[0]).toBe(false)
    expect(window.localStorage.getItem(COLLAPSED_KEY)).toBe('true')

    act(() => result.current[1](true))

    expect(window.localStorage.getItem(COLLAPSED_KEY)).toBe('false')
  })

  it('starts expanded and keeps the change in memory when storage is blocked', () => {
    vi.mocked(window.localStorage.getItem).mockImplementationOnce(() => {
      throw new Error('storage blocked')
    })
    const { result } = renderHook(() => useSidebarOpen())
    expect(result.current[0]).toBe(true)

    vi.mocked(window.localStorage.setItem).mockImplementationOnce(() => {
      throw new Error('storage blocked')
    })
    act(() => result.current[1](false))

    expect(result.current[0]).toBe(false)
  })
})

describe('useSidebarOpen on the workshop board and planner', () => {
  it.each(['/workshop/board', '/workshop/planner'])('starts collapsed at 1279 px on %s without a stored choice', (path) => {
    setViewportWidth(1279)

    const { result } = renderHook(() => useSidebarOpen(path))

    expect(result.current[0]).toBe(false)
  })

  it('starts expanded at 1280 px on the board', () => {
    const { result } = renderHook(() => useSidebarOpen('/workshop/board'))

    expect(result.current[0]).toBe(true)
  })

  it('keeps the 1024 px rule on other pages', () => {
    setViewportWidth(1100)

    const { result } = renderHook(() => useSidebarOpen('/inventory'))

    expect(result.current[0]).toBe(true)
  })

  it('collapses when the route changes to the board and expands again on another page', () => {
    setViewportWidth(1100)
    const { result, rerender } = renderHook(({ path }) => useSidebarOpen(path), { initialProps: { path: '/inventory' } })
    expect(result.current[0]).toBe(true)

    rerender({ path: '/workshop/board' })
    expect(result.current[0]).toBe(false)

    rerender({ path: '/customers' })
    expect(result.current[0]).toBe(true)
  })

  it('keeps a manual expand across board and planner', () => {
    setViewportWidth(1100)
    const { result, rerender } = renderHook(({ path }) => useSidebarOpen(path), { initialProps: { path: '/workshop/board' } })

    act(() => result.current[1](true))
    rerender({ path: '/workshop/planner' })

    expect(result.current[0]).toBe(true)
  })
})

describe('useSidebarGroupOpen', () => {
  it('starts open for a group without a stored choice', () => {
    const { result } = renderHook(() => useSidebarGroupOpen('sales'))

    expect(result.current[0]).toBe(true)
  })

  it('starts closed when the group was closed before', () => {
    window.localStorage.setItem(GROUPS_KEY, '{"sales":false}')

    const { result } = renderHook(() => useSidebarGroupOpen('sales'))

    expect(result.current[0]).toBe(false)
  })

  it.each(['{"sales":"no"}', 'not json', '[false]', 'null'])('ignores the stored value %s', (raw) => {
    window.localStorage.setItem(GROUPS_KEY, raw)

    const { result } = renderHook(() => useSidebarGroupOpen('sales'))

    expect(result.current[0]).toBe(true)
  })

  it('stores a change and keeps the state of the other groups', () => {
    window.localStorage.setItem(GROUPS_KEY, '{"finance":false}')
    const { result } = renderHook(() => useSidebarGroupOpen('sales'))

    act(() => result.current[1](false))

    expect(result.current[0]).toBe(false)
    expect(JSON.parse(window.localStorage.getItem(GROUPS_KEY) ?? '{}')).toEqual({ finance: false, sales: false })
  })

  it('reads the stored choice again after a remount', () => {
    const first = renderHook(() => useSidebarGroupOpen('workshop'))
    act(() => first.result.current[1](false))
    first.unmount()

    const second = renderHook(() => useSidebarGroupOpen('workshop'))

    expect(second.result.current[0]).toBe(false)
  })

  it('keeps the change in memory when storage is blocked', () => {
    vi.mocked(window.localStorage.setItem).mockImplementationOnce(() => {
      throw new Error('storage blocked')
    })
    const { result } = renderHook(() => useSidebarGroupOpen('vehicles'))

    act(() => result.current[1](false))

    expect(result.current[0]).toBe(false)
  })
})
