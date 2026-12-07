import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useGlobalSearchTypeAhead } from './useGlobalSearchTypeAhead'

function press(key: string, target: Element | Document = document) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

describe('useGlobalSearchTypeAhead', () => {
  it('buffers printable keys and backspace while open', () => {
    const { result } = renderHook(() => useGlobalSearchTypeAhead(true))
    press('q')
    press('a')
    press('x')
    press('Backspace')
    expect(result.current).toBe('qa')
  })

  it('ignores keys while closed and clears on close', () => {
    const { result, rerender } = renderHook(({ open }) => useGlobalSearchTypeAhead(open), {
      initialProps: { open: true },
    })
    press('q')
    expect(result.current).toBe('q')
    rerender({ open: false })
    expect(result.current).toBe('')
    press('z')
    expect(result.current).toBe('')
  })

  it('leaves keys typed into a real input alone', () => {
    const input = document.createElement('input')
    document.body.append(input)
    const { result } = renderHook(() => useGlobalSearchTypeAhead(true))
    const event = new KeyboardEvent('keydown', { key: 'q', bubbles: true, cancelable: true })
    act(() => {
      input.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(false)
    expect(result.current).toBe('')
    input.remove()
  })
})
