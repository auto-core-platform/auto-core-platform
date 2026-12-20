import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useGlobalSearchTypeAhead } from './useGlobalSearchTypeAhead'

function press(key: string, init: KeyboardEventInit = {}, target: Element | Document = document) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

describe('useGlobalSearchTypeAhead', () => {
  it('buffers printable keys while open', () => {
    const { result } = renderHook(() => useGlobalSearchTypeAhead(true))
    press('q')
    press('a')
    expect(result.current[0]).toBe('qa')
  })

  it('ignores modifier combinations and named keys', () => {
    const { result } = renderHook(() => useGlobalSearchTypeAhead(true))
    for (const [key, init] of [
      ['k', { ctrlKey: true }],
      ['k', { metaKey: true }],
      ['k', { altKey: true }],
      ['Enter', {}],
      ['Tab', {}],
      ['Escape', {}],
    ] as const) {
      expect(press(key, init).defaultPrevented).toBe(false)
    }
    expect(result.current[0]).toBe('')
  })

  it('ignores keys while closed and clears on close', () => {
    const { result, rerender } = renderHook(({ open }) => useGlobalSearchTypeAhead(open), {
      initialProps: { open: true },
    })
    press('q')
    expect(result.current[0]).toBe('q')
    rerender({ open: false })
    expect(result.current[0]).toBe('')
    expect(press('z').defaultPrevented).toBe(false)
  })

  it('buffers keys typed while a page input still has focus', () => {
    const input = document.createElement('input')
    document.body.append(input)
    const { result } = renderHook(() => useGlobalSearchTypeAhead(true))
    expect(press('q', {}, input).defaultPrevented).toBe(true)
    press('a', {}, input)
    expect(result.current[0]).toBe('qa')
    input.remove()
  })

  it('leaves keys typed into an input inside the palette alone', () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const input = document.createElement('input')
    dialog.append(input)
    document.body.append(dialog)
    const { result } = renderHook(() => useGlobalSearchTypeAhead(true))
    expect(press('q', {}, input).defaultPrevented).toBe(false)
    expect(result.current[0]).toBe('')
    dialog.remove()
  })

  it('stops touching keys once the palette has consumed the buffer', () => {
    const button = document.createElement('button')
    document.body.append(button)
    const { result } = renderHook(() => useGlobalSearchTypeAhead(true))
    press('q')
    act(() => result.current[1]())
    expect(result.current[0]).toBe('')
    expect(press(' ', {}, button).defaultPrevented).toBe(false)
    expect(press('a', {}, button).defaultPrevented).toBe(false)
    expect(result.current[0]).toBe('')
    button.remove()
  })
})
