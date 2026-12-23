import { describe, expect, it } from 'vitest'

import type { CustomerMergePreview } from '@/api/customer-merge'
import { describeMergeState } from './customer-merge-state'

const idle = { data: undefined, isError: false, error: null }
const loaded = (blockedBy: string | null) => ({ ...idle, data: { blockedBy } as unknown as CustomerMergePreview })

describe('describeMergeState', () => {
  it('asks for a target first', () => {
    expect(describeMergeState(false, idle)).toEqual({ reasonKey: 'merge.reasonTarget', error: null })
  })

  it('waits for the preview', () => {
    expect(describeMergeState(true, idle)).toEqual({ reasonKey: 'merge.reasonPreview', error: null })
  })

  it('allows a pair without a blocker', () => {
    expect(describeMergeState(true, loaded(null))).toEqual({ reasonKey: null, error: null })
  })

  it('explains a blocked pair', () => {
    const state = describeMergeState(true, loaded('CUSTOMER_MERGE_ERASED'))
    expect(state.reasonKey).toBe('merge.reasonBlocked')
    expect(state.error).toBeTruthy()
  })

  it('shows a failed preview', () => {
    const state = describeMergeState(true, { ...idle, isError: true, error: new Error('offline') })
    expect(state.reasonKey).toBe('merge.reasonBlocked')
    expect(state.error).toBeTruthy()
  })
})
