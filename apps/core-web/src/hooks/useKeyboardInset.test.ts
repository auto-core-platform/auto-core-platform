import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computeKeyboardInset, useKeyboardInset } from './useKeyboardInset'

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.style.removeProperty('--kb-inset')
})

describe('computeKeyboardInset', () => {
  it('is the covered height and never negative', () => {
    expect(computeKeyboardInset(800, { height: 500, offsetTop: 0 })).toBe(300)
    expect(computeKeyboardInset(800, { height: 500, offsetTop: 50 })).toBe(250)
    expect(computeKeyboardInset(800, { height: 800, offsetTop: 0 })).toBe(0)
    expect(computeKeyboardInset(500, { height: 800, offsetTop: 0 })).toBe(0)
  })
})

describe('useKeyboardInset', () => {
  it('sets --kb-inset from the visual viewport and removes it on unmount', () => {
    const listeners: Record<string, () => void> = {}
    const viewport = {
      height: 480, offsetTop: 0,
      addEventListener: (name: string, fn: () => void) => { listeners[name] = fn },
      removeEventListener: vi.fn(),
    }
    vi.stubGlobal('visualViewport', viewport)
    const { unmount } = renderHook(() => useKeyboardInset(true))
    const expected = `${Math.max(0, Math.round(window.innerHeight - 480))}px`
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe(expected)
    viewport.height = window.innerHeight
    listeners.resize()
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px')
    unmount()
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('')
  })

  it('does nothing when inactive', () => {
    vi.stubGlobal('visualViewport', { height: 100, offsetTop: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    renderHook(() => useKeyboardInset(false))
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('')
  })
})
