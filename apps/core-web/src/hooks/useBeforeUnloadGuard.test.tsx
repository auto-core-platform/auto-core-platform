import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useBeforeUnloadGuard } from './useBeforeUnloadGuard'

function fireBeforeUnload(): BeforeUnloadEvent {
  const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent
  window.dispatchEvent(event)
  return event
}

describe('useBeforeUnloadGuard', () => {
  it('blocks leaving while active', () => {
    renderHook(() => useBeforeUnloadGuard(true))
    expect(fireBeforeUnload().defaultPrevented).toBe(true)
  })

  it('does not block when inactive and releases on unmount', () => {
    const inactive = renderHook(() => useBeforeUnloadGuard(false))
    expect(fireBeforeUnload().defaultPrevented).toBe(false)
    inactive.unmount()

    const active = renderHook(() => useBeforeUnloadGuard(true))
    active.unmount()
    expect(fireBeforeUnload().defaultPrevented).toBe(false)
  })
})
