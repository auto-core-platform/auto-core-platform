import { describe, expect, it } from 'vitest'

import type { ImportJob } from '@/api/imports'

import { needsSnapshotConfirmation, openItemsComparison } from './import-open-items-comparison'

const job = (comparison: Record<string, unknown> | undefined) =>
  ({ totals: { open_items_comparison: comparison } }) as unknown as ImportJob

const base = { current_count: 4, large_drop: false, source_changed: false }

describe('open items comparison', () => {
  it('is absent without a current snapshot or without a comparison', () => {
    expect(openItemsComparison(null)).toBeNull()
    expect(openItemsComparison(job(undefined))).toBeNull()
    expect(openItemsComparison(job({ ...base, current_count: 0 }))).toBeNull()
  })

  it('asks for confirmation on a large drop or another source system only', () => {
    expect(needsSnapshotConfirmation(job(base))).toBe(false)
    expect(needsSnapshotConfirmation(job({ ...base, large_drop: true }))).toBe(true)
    expect(needsSnapshotConfirmation(job({ ...base, source_changed: true }))).toBe(true)
  })
})
