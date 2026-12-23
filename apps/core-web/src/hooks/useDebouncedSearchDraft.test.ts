import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDebouncedSearchDraft } from './useDebouncedSearchDraft'

function setup() {
  const onCommit = vi.fn()
  const view = renderHook(({ value }) => useDebouncedSearchDraft(value, onCommit), { initialProps: { value: '' } })
  const type = (text: string) => act(() => view.result.current[1](text))
  const pause = () => act(() => vi.advanceTimersByTime(300))
  return { onCommit, type, pause, arrive: (value: string) => view.rerender({ value }), draft: () => view.result.current[0] }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useDebouncedSearchDraft', () => {
  it('commits the trimmed text once after the pause and keeps the typed space', () => {
    const box = setup()
    box.type('Muster ')
    expect(box.onCommit).not.toHaveBeenCalled()
    box.pause()
    box.arrive('Muster')
    box.pause()
    expect(box.onCommit.mock.calls).toEqual([['Muster']])
    expect(box.draft()).toBe('Muster ')
  })

  it('keeps a keystroke typed before the own term arrives', () => {
    const box = setup()
    box.type('Mus')
    box.pause()
    box.type('Must')
    box.arrive('Mus')
    expect(box.draft()).toBe('Must')
    box.pause()
    expect(box.onCommit.mock.calls).toEqual([['Mus'], ['Must']])
  })

  it('follows a value from outside, also one it sent before', () => {
    const box = setup()
    box.type('Beta')
    box.pause()
    box.arrive('Beta')
    box.arrive('')
    expect(box.draft()).toBe('')
    box.arrive('Beta')
    expect(box.draft()).toBe('Beta')
  })
})
