import { act, renderHook } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { usePickQueueDrawer } from './use-pick-queue-drawer'

function renderDrawer(url: string) {
  return renderHook(() => ({ drawer: usePickQueueDrawer(), search: useLocation().search }), {
    wrapper: ({ children }) => <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>,
  })
}

describe('usePickQueueDrawer', () => {
  it('keeps the opened order in the address next to the search and removes it on close', () => {
    const { result } = renderDrawer('/workshop/pick-list?search=WO')

    act(() => result.current.drawer.openRow({ id: 'order-1', stage: 'PICK' as never }))
    expect(result.current.search).toBe('?search=WO&pick=order-1')
    expect(result.current.drawer.isOpen).toBe(true)

    act(() => result.current.drawer.onOpenChange(false))
    expect(result.current.search).toBe('?search=WO')
    expect(result.current.drawer.isOpen).toBe(false)
  })

  it('reopens the order named in the address after a reload', () => {
    const { result } = renderDrawer('/workshop/pick-list?pick=order-1')

    expect(result.current.drawer.isOpen).toBe(true)
    expect(result.current.drawer.activeOrderId).toBe('order-1')
  })
})
