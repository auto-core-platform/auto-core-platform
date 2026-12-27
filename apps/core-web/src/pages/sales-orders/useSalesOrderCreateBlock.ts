import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import {
  useCustomerBlockOverrideDraft,
  type CustomerBlockOverridePayload,
} from '@/components/customers/CustomerBlockOverrideControl'
import { useDraftHold } from './useDraftHold'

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
  const { isHeld, releasedPayload, release, hold } = useDraftHold<CustomerBlockOverridePayload>({
    held: blocked,
    blocked: override.blocksSubmit(blocked),
    payload: () => override.payloadFor(blocked),
    decision: JSON.stringify([customer?.id, overrideEnabled, overrideReason]),
  })

  const reset = () => {
    override.setOverrideEnabled(false)
    override.setOverrideReason('')
  }

  const reason = override.blocksSubmit(blocked)
    ? t(override.isOwner ? 'orders.block.overrideNeeded' : 'orders.block.noNewOrder')
    : null

  /** A blocked customer's order is held: only "Done" sends it. */
  const savesByItself = customer !== null && !blocked

  return { blocked, savesByItself, override, reason, isHeld, overridePayload: releasedPayload, release, hold, reset }
}
