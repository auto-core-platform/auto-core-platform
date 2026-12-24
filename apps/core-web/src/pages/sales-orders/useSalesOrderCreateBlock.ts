import { useCallback, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import {
  useCustomerBlockOverrideDraft,
  type CustomerBlockOverridePayload,
} from '@/components/customers/CustomerBlockOverrideControl'

/**
 * Full block on the new-order page: the draft is not autosaved for such a customer. An owner releases it with
 * "Done" after giving a reason; the reason then travels with the save. The release is for that one "Done" and the
 * override as it stood: unticking it, editing the reason or changing the customer holds the draft again.
 */
export function useSalesOrderCreateBlock(customer: Customer | null) {
  const { t } = useTranslation('sales')
  const override = useCustomerBlockOverrideDraft()
  const blocked = customer?.block_level === 'ALL'
  const { overrideEnabled, overrideReason } = override
  const blockedRef = useRef(blocked)
  const heldRef = useRef(false)
  const payloadRef = useRef<CustomerBlockOverridePayload | undefined>(undefined)

  const hold = useCallback(() => {
    heldRef.current = blockedRef.current
    payloadRef.current = undefined
  }, [])

  useLayoutEffect(() => {
    blockedRef.current = blocked
    hold()
  }, [hold, blocked, customer?.id, overrideEnabled, overrideReason])

  const isHeld = useCallback(() => heldRef.current, [])
  const overridePayload = useCallback(() => payloadRef.current, [])

  /** False while the block stands; otherwise the draft may be saved. */
  const release = () => {
    if (override.blocksSubmit(blocked)) return false
    payloadRef.current = override.payloadFor(blocked)
    heldRef.current = false
    return true
  }

  const reset = () => {
    override.setOverrideEnabled(false)
    override.setOverrideReason('')
  }

  const reason = override.blocksSubmit(blocked)
    ? t(override.isOwner ? 'orders.block.overrideNeeded' : 'orders.block.noNewOrder')
    : null

  /** A blocked customer's order is held: only "Done" sends it. */
  const savesByItself = customer !== null && !blocked

  return { blocked, savesByItself, override, reason, isHeld, overridePayload, release, hold, reset }
}
