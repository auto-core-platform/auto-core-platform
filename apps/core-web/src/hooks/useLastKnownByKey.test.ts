import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useLastKnownByKey } from './useLastKnownByKey'

describe('useLastKnownByKey', () => {
  it('keeps the last value per key while the value is missing', () => {
    const { result, rerender } = renderHook(({ key, value }) => useLastKnownByKey(key, value), {
      initialProps: { key: 'a', value: 11 as number | undefined },
    })
    expect(result.current).toBe(11)
    rerender({ key: 'a', value: undefined })
    expect(result.current).toBe(11)
    rerender({ key: 'b', value: undefined })
    expect(result.current).toBeUndefined()
    rerender({ key: 'a', value: undefined })
    expect(result.current).toBe(11)
  })
})
