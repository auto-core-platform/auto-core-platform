import { describe, expect, it } from 'vitest'

import { isNetworkError } from './network-error'

describe('isNetworkError', () => {
  it('recognises a rejected fetch and a failed Firebase token refresh', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isNetworkError(Object.assign(new Error('x'), { code: 'auth/network-request-failed' }))).toBe(true)
  })

  it('does not treat server answers or other errors as offline', () => {
    expect(isNetworkError(Object.assign(new Error('x'), { status: 500 }))).toBe(false)
    expect(isNetworkError(new Error('boom'))).toBe(false)
    expect(isNetworkError(undefined)).toBe(false)
  })
})
