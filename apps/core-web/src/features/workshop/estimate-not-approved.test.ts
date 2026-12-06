import { describe, expect, it } from 'vitest'
import { estimateNotApprovedNumber } from './estimate-not-approved'

describe('estimateNotApprovedNumber', () => {
  it('returns the estimate number of the refusal', () => {
    const error = {
      response: {
        status: 409,
        data: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED', estimateNumber: 'KV-2026-0004' },
      },
    }
    expect(estimateNotApprovedNumber(error)).toBe('KV-2026-0004')
  })

  it('is null for any other error', () => {
    expect(estimateNotApprovedNumber(new Error('boom'))).toBeNull()
    expect(
      estimateNotApprovedNumber({ response: { status: 409, data: { code: 'WORKSHOP_ORDER_NOT_COMPLETED' } } }),
    ).toBeNull()
  })
})
