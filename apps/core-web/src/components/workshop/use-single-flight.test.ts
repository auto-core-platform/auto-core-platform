import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useSingleFlight } from './use-single-flight'

describe('useSingleFlight (AUT-4016)', () => {
  it('is busy from the call itself until the submit settles, without a re-render', async () => {
    const { result } = renderHook(() => useSingleFlight())
    let finish: () => void = () => {}

    const running = result.current.run(() => new Promise<void>((resolve) => { finish = resolve }))
    expect(result.current.isBusy()).toBe(true)

    finish()
    await running
    expect(result.current.isBusy()).toBe(false)
  })

  it('is free again after a failed submit', async () => {
    const { result } = renderHook(() => useSingleFlight())
    await expect(result.current.run(() => Promise.reject(new Error('offline')))).rejects.toThrow('offline')
    expect(result.current.isBusy()).toBe(false)
  })
})
