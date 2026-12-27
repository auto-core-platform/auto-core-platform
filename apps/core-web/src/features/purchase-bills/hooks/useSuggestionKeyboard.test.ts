import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { getSuggestionOptions, stepOption, useSuggestionKeyboard } from './useSuggestionKeyboard'
import type { PurchaseBillFormModel } from '../form-model'

const part = (id: string) => ({ id, sku: id, name: id })

function makeForm(overrides: Record<string, unknown> = {}) {
  const form = {
    searchQuery: 'OF-100',
    debouncedSearchQuery: 'OF-100',
    isInventoryFetching: false,
    freeTextCandidate: null,
    filteredInventory: [part('a'), part('b')],
    otherInventory: [part('c')],
    stagePart: vi.fn(),
    addFreeTextLine: vi.fn(),
    lines: [],
    ...overrides,
  }
  return form as unknown as PurchaseBillFormModel & typeof form
}

const key = (name: string) =>
  ({ key: name, preventDefault: vi.fn() }) as unknown as React.KeyboardEvent<HTMLInputElement>

describe('suggestion keyboard (AUT-2344)', () => {
  it('lists parts in order, or only the free-text offer when nothing matched', () => {
    expect(getSuggestionOptions(makeForm())).toEqual(['a', 'b', 'c'])
    expect(getSuggestionOptions(makeForm({ freeTextCandidate: 'x' }))).toEqual(['free-text-line'])
  })

  it('wraps around in both directions', () => {
    expect(stepOption(['a', 'b', 'c'], 'c', 1)).toBe('a')
    expect(stepOption(['a', 'b', 'c'], 'a', -1)).toBe('c')
  })

  it('Enter stages the first hit, arrow down picks the next one', () => {
    const form = makeForm()
    const onStaged = vi.fn()
    const { result } = renderHook(() => useSuggestionKeyboard(form, true, onStaged))
    act(() => result.current.onKeyDown(key('ArrowDown')))
    act(() => result.current.onKeyDown(key('Enter')))
    expect(form.stagePart).toHaveBeenCalledWith(form.filteredInventory[1])
    expect(onStaged).toHaveBeenCalled()
  })

  it('Enter does not stage while typed text is ahead of the debounced query', () => {
    const form = makeForm({ searchQuery: 'OF-1008' })
    const { result } = renderHook(() => useSuggestionKeyboard(form, true, vi.fn()))
    act(() => result.current.onKeyDown(key('Enter')))
    expect(form.stagePart).not.toHaveBeenCalled()
  })

  it('Enter does not stage while the inventory request is running', () => {
    const form = makeForm({ isInventoryFetching: true })
    const { result } = renderHook(() => useSuggestionKeyboard(form, true, vi.fn()))
    act(() => result.current.onKeyDown(key('Enter')))
    expect(form.stagePart).not.toHaveBeenCalled()
  })
})
