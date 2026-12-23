import { describe, expect, it } from 'vitest'
import { extraWorkConflictOf } from './extra-work'
import { extraWorkWarningOf } from './use-extra-work-warning'
import type { WorkshopEstimate } from '@/api/workshop-estimates'

const refusal = (data: Record<string, unknown>) => ({ response: { status: 409, data } })

describe('extraWorkConflictOf (AUT-3871)', () => {
  it('reads the amounts and the decline of a refusal', () => {
    const conflict = extraWorkConflictOf(
      refusal({
        code: 'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED',
        estimateNumber: 'KV-2026-0004',
        approvedGross: '323.88',
        currentGross: '611.88',
        declined: 'true',
      }),
    )

    expect(conflict).toEqual({
      estimateNumber: 'KV-2026-0004',
      approvedGross: '323.88',
      currentGross: '611.88',
      declined: true,
    })
  })

  it('leaves other errors to their own handling', () => {
    expect(extraWorkConflictOf(refusal({ code: 'WORKSHOP_ESTIMATE_NOT_APPROVED' }))).toBeNull()
  })
})

describe('extraWorkWarningOf (AUT-3871)', () => {
  const estimate = (warning: Record<string, unknown> | null) => ({ overrun_warning: warning }) as unknown as WorkshopEstimate
  const open = { requires_customer_notice: true, total_over_threshold: false, new_work_lines: false }

  it('warns at the threshold and for new work while the customer is not informed', () => {
    expect(extraWorkWarningOf(estimate({ ...open, total_over_threshold: true, new_work_lines: true }))).toBe('overThreshold')
    expect(extraWorkWarningOf(estimate({ ...open, new_work_lines: true }))).toBe('newWork')
  })

  it('stays silent without a warning or once the customer was told', () => {
    expect(extraWorkWarningOf(estimate(null))).toBeNull()
    expect(extraWorkWarningOf(estimate({ ...open, total_over_threshold: true, requires_customer_notice: false }))).toBeNull()
  })
})
