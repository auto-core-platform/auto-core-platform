import { describe, expect, it, vi } from 'vitest'
import type { PurchaseInvoice } from '@/api/types'
import { executeReturnPurchaseBill } from './usePurchaseBillForm'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

async function returnBill(conflicted: boolean) {
  const mutateAsync = vi.fn(async () => ({ id: 'pb-1' }) as PurchaseInvoice)
  const onSuccess = vi.fn()
  await executeReturnPurchaseBill({
    initialId: 'pb-1',
    reason: 'Falsche Menge',
    returnMutation: { mutateAsync },
    flush: async () => !conflicted,
    hasConflict: () => conflicted,
    clearPendingSave: vi.fn(),
    onSuccess,
    setIsPosting: vi.fn(),
  })
  return { mutateAsync, onSuccess }
}

describe('executeReturnPurchaseBill (AUT-3259)', () => {
  it('WHEN the save before the return met a change THEN the draft is not returned', async () => {
    const { mutateAsync, onSuccess } = await returnBill(true)

    expect(mutateAsync).not.toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('WHEN there is no conflict THEN the draft is returned with the reason', async () => {
    const { mutateAsync, onSuccess } = await returnBill(false)

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'pb-1', reason: 'Falsche Menge' })
    expect(onSuccess).toHaveBeenCalled()
  })
})
