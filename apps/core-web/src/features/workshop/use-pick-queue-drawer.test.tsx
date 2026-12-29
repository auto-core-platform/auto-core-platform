import { act, renderHook } from '@testing-library/react'
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { usePickQueueDrawer } from './use-pick-queue-drawer'

// BrowserRouter like the app: a late write is only dangerous against the real browser address.
function renderDrawer(url: string) {
  window.history.replaceState(null, '', url)
  return renderHook(() => ({ drawer: usePickQueueDrawer(), location: useLocation(), navigate: useNavigate() }), {
    wrapper: BrowserRouter,
  })
}

const address = () => `${window.location.pathname}${window.location.search}`
const row = (id: string) => ({ id, stage: 'PICK' as never })

describe('usePickQueueDrawer', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'))

  it('keeps the opened order in the address next to the search and removes it on close', () => {
    const { result } = renderDrawer('/workshop/pick-list?search=WO')

    act(() => result.current.drawer.openRow(row('order-1')))
    expect(address()).toBe('/workshop/pick-list?search=WO&pick=order-1')
    expect(result.current.drawer.isOpen).toBe(true)

    act(() => result.current.drawer.onOpenChange(false))
    expect(address()).toBe('/workshop/pick-list?search=WO')
    expect(result.current.drawer.isOpen).toBe(false)
  })

  it('reopens the order named in the address after a reload', () => {
    const { result } = renderDrawer('/workshop/pick-list?pick=order-1')

    expect(result.current.drawer.isOpen).toBe(true)
    expect(result.current.drawer.activeOrderId).toBe('order-1')
  })

  it('does not pull the user back when a booking finishes after they left the list', () => {
    const { result } = renderDrawer('/workshop/pick-list?pick=order-1')
    const lateClose = result.current.drawer.onOpenChange

    act(() => result.current.drawer.onOpenChange(false))
    act(() => void result.current.navigate('/workshop/orders/order-9'))
    act(() => lateClose(false))

    expect(address()).toBe('/workshop/orders/order-9')
  })

  it('does nothing when the list is gone, even if the address is the list again', () => {
    const { result, unmount } = renderDrawer('/workshop/pick-list?pick=order-1')
    const lateClose = result.current.drawer.onOpenChange

    unmount()
    window.history.replaceState(null, '', '/workshop/pick-list?search=new')
    act(() => lateClose(false))

    expect(address()).toBe('/workshop/pick-list?search=new')
  })

  it('keeps a search changed while the booking ran', () => {
    const { result } = renderDrawer('/workshop/pick-list?pick=order-1')
    const lateClose = result.current.drawer.onOpenChange

    act(() => result.current.drawer.onOpenChange(false))
    act(() => void result.current.navigate('/workshop/pick-list?search=new'))
    act(() => lateClose(false))

    expect(address()).toBe('/workshop/pick-list?search=new')
  })

  it('leaves another order opened in the meantime open', () => {
    const { result } = renderDrawer('/workshop/pick-list?pick=order-1')
    const lateClose = result.current.drawer.onOpenChange

    act(() => result.current.drawer.onOpenChange(false))
    act(() => result.current.drawer.openRow(row('order-2')))
    act(() => lateClose(false))

    expect(result.current.drawer.activeOrderId).toBe('order-2')
  })
})
