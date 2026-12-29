import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { CostBearer, WarrantyClaim, WorkshopTask } from '@/api/types'
import { useFinanceSettings } from '@/api/useFinance'
import { usePayerChange } from '@/components/workshop/usePayerChange'
import type { WarrantyClaimPageHandlers } from '@/features/actions/warranty-claim-actions'
import { claimedTasks, isAlreadyBilled, payerBlock, tasksToSwitch, type OrderBilling } from './claim-billing'

type UseClaimPayerOptions = {
  orderId: string
  claim: WarrantyClaim
  tasks: WorkshopTask[]
  order: OrderBilling
}

/**
 * AUT-4204: who pays the claimed tasks once the claim is approved or rejected, and the one click that sets the
 * tasks' cost bearer. Only orders and drafts change: a line on an issued invoice stays as it is.
 */
export function useClaimPayer({ orderId, claim, tasks, order }: UseClaimPayerOptions) {
  const { t } = useTranslation(['workshop', 'enums'])
  const outcome = claim.status === 'APPROVED' || claim.status === 'REJECTED' ? claim.status : null
  const settings = useFinanceSettings(undefined, { enabled: outcome !== null })
  const payerChange = usePayerChange(orderId)
  const splitEnabled = settings.data?.split_invoicing_enabled === true
  const claimed = outcome ? claimedTasks(claim, tasks, splitEnabled, order.billedLineItemIds) : []

  const blockedReasonFor = (split: boolean, lines: typeof claimed) => {
    if (isAlreadyBilled(order, lines)) return t('workshop:warranty.billing.billed')
    return split ? undefined : t('workshop:warranty.billing.splitOff')
  }

  const payerBlockedReason = (payer: CostBearer, lines: typeof claimed) => {
    const block = payerBlock(order, lines, payer)
    if (block === 'invoiced') {
      return t('workshop:warranty.billing.payerInvoiced', { payer: t(`enums:costBearer.${payer}`) })
    }
    return block === 'ownBearer' ? t('workshop:warranty.billing.ownBearer') : undefined
  }

  const choose = async (payer: CostBearer) => {
    // Cmd+K can run this before the settings have arrived, so they are awaited here.
    const data = settings.data ?? (await settings.refetch()).data
    if (!data) {
      toast.error(t('workshop:warranty.billing.switchFailed'))
      return
    }
    const split = data.split_invoicing_enabled === true
    const current = claimedTasks(claim, tasks, split, order.billedLineItemIds)
    const blocked = blockedReasonFor(split, current) ?? payerBlockedReason(payer, current)
    if (blocked) {
      toast.error(blocked)
      return
    }
    // AUT-4749: each task asks about its prices first; cancelling one stops here.
    for (const { taskId } of tasksToSwitch(current, payer)) {
      const task = tasks.find((entry) => entry.id === taskId)
      if (!task) continue
      const changed = await payerChange.change({
        task,
        target: { costBearer: payer },
        failure: t('workshop:warranty.billing.switchFailed'),
        // The invoice of a paying manufacturer or goodwill carries the claim it belongs to.
        ...(outcome === 'APPROVED' ? { warrantyClaimId: claim.id } : {}),
      })
      if (!changed) return
    }
    toast.success(t('workshop:warranty.billing.switched', { payer: t(`enums:costBearer.${payer}`) }))
  }

  const handlers: Required<Pick<WarrantyClaimPageHandlers, 'payCustomer' | 'payWarranty' | 'payGoodwill' | 'payInternal'>> = {
    payCustomer: () => void choose('CUSTOMER'),
    payWarranty: () => void choose('WARRANTY'),
    payGoodwill: () => void choose('GOODWILL'),
    payInternal: () => void choose('INTERNAL'),
  }

  return {
    outcome: settings.data ? outcome : null,
    claimed,
    blockedReason: blockedReasonFor(splitEnabled, claimed),
    payerBlockedReason: (option: CostBearer) => payerBlockedReason(option, claimed),
    isSaving: payerChange.pending,
    dialog: payerChange.dialog,
    handlers,
  }
}
