import { describe, expect, it } from 'vitest'
import { isRepeatedClick } from './line-group-click'

describe('isRepeatedClick', () => {
  it('takes a single click after the row last changed', () => {
    expect(isRepeatedClick({ detail: 1, timeStamp: 900 }, 0)).toBe(false)
    expect(isRepeatedClick({ detail: 1, timeStamp: 2400 }, 2300)).toBe(false)
  })

  it('ignores the second press of a double click, so the row stays open', () => {
    expect(isRepeatedClick({ detail: 2, timeStamp: 2400 }, 2300)).toBe(true)
  })

  it('ignores a click made while the busy page had not shown the open row yet', () => {
    expect(isRepeatedClick({ detail: 1, timeStamp: 1500 }, 2300)).toBe(true)
  })

  it('always takes the keyboard', () => {
    expect(isRepeatedClick({ detail: 0, timeStamp: 1500 }, 2300)).toBe(false)
  })
})
