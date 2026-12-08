import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useIsTabletViewport } from './use-mobile'

function mockMatches(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
  )
}

afterEach(() => vi.restoreAllMocks())

describe('useIsTabletViewport', () => {
  it('is true when the tablet range matches', () => {
    mockMatches(true)
    expect(renderHook(() => useIsTabletViewport()).result.current).toBe(true)
  })

  it('asks for 768 to 1023 px and is false outside it', () => {
    mockMatches(false)
    expect(renderHook(() => useIsTabletViewport()).result.current).toBe(false)
    expect(window.matchMedia).toHaveBeenCalledWith('(min-width: 768px) and (max-width: 1023px)')
  })
})
