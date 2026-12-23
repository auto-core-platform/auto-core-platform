import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { advertisingBlockQuery } from '@/api/customer-advertising-block'
import { canLiftCustomerPrivacyObjection } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { ACTION_DIALOG_SEARCH_PARAM } from '@/features/actions/use-action-dialog-param'

/**
 * After a new marketing consent: says that a block still applies and opens the offer to remove it.
 * The block is never removed here. A failed load stays quiet; the block card shows that error.
 */
export function useBlockReminder(customerId: string) {
  const { t } = useTranslation('customers')
  const queryClient = useQueryClient()
  const access = useAccess()
  const [, setSearchParams] = useSearchParams()

  const open = (actionId: string) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set(ACTION_DIALOG_SEARCH_PARAM, actionId)
        return next
      },
      { replace: true },
    )

  return () => {
    void queryClient
      .fetchQuery({ ...advertisingBlockQuery(customerId), staleTime: 0 })
      .then((state) => {
        if (state.mail_stop.active) {
          open(ENTITY_ACTION_IDS.customerRemoveAdvertisingBlock)
          return
        }
        if (!state.privacy_objection.active) return
        if (canLiftCustomerPrivacyObjection(access)) open(ENTITY_ACTION_IDS.customerLiftPrivacyObjection)
        else toast.warning(t('advertisingBlock.objectionStillApplies'))
      })
      .catch(() => undefined)
  }
}
