import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { useBankCollectiveDialog } from './useBankCollectiveDialog'

const debit = (over: Partial<BankTransactionItem> = {}) =>
  ({ id: 'tx', is_credit: false, is_return_debit: false, currency: 'EUR', status: 'UNMATCHED', ...over }) as BankTransactionItem

describe('useBankCollectiveDialog (AUT-4617)', () => {
  it('opens for an open supplier debit', () => {
    const { result } = renderHook(() => useBankCollectiveDialog(debit(), true))
    act(() => result.current.request?.())
    expect(result.current.open).toBe(true)
  })

  it.each([
    ['a credit', debit({ is_credit: true }), true],
    ['a returned direct debit', debit({ is_return_debit: true }), true],
    ['a foreign booking', debit({ currency: 'CHF' }), true],
    ['a matched debit', debit({ status: 'MATCHED' }), true],
    ['a reader without the right', debit(), false],
  ])('offers nothing for %s', (_, tx, canManage) => {
    const { result } = renderHook(() => useBankCollectiveDialog(tx, canManage))
    expect(result.current.request).toBeUndefined()
  })
})
