import { describe, expect, it } from 'vitest'
import { billPostFlags, isRoundableDifference } from './post-rounding'

describe('rounding a bill to the document total (AUT-3265)', () => {
  it.each([0.01, -0.01, 0.05, -0.05])('WHEN the difference is %s THEN the post rounds', (difference) => {
    expect(billPostFlags(difference)).toEqual({ acknowledgeTotalDifference: false, roundToDocumentTotal: true })
  })

  it.each([0.06, -0.06, 6.8])('WHEN the difference is %s THEN the post only acknowledges it', (difference) => {
    expect(billPostFlags(difference)).toEqual({ acknowledgeTotalDifference: true })
  })

  it.each([0, null])('WHEN there is no difference (%s) THEN neither flag is set', (difference) => {
    expect(isRoundableDifference(difference)).toBe(false)
    expect(billPostFlags(difference)).toEqual({ acknowledgeTotalDifference: false })
  })
})
