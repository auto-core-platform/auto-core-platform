import { useTranslation } from 'react-i18next'

import { useWorkshopEstimateQuoteTarget } from '@/api/workshop-estimates'

/**
 * AUT-2843: announces where "Neuer Kostenvoranschlag" goes. Nothing is promised while the check runs or after it
 * failed; a failed check does not block the submit.
 */
export function useNewEstimateTarget(customerId: string, vehicleId: string, submitting: boolean) {
  const { t } = useTranslation('workshop')
  const picked = Boolean(customerId && vehicleId)
  const query = useWorkshopEstimateQuoteTarget(customerId, vehicleId, !submitting)
  const newOrder = { hint: t('estimateQuote.createsOrder'), submitLabel: t('estimateQuote.submit') }
  if (!picked) return { ...newOrder, checking: false, blockedReason: '' }

  const { target, orderNumber: order, estimateNumber: number } = query.data ?? {}
  const views = {
    NEW_ORDER: newOrder,
    OPEN_ORDER: { hint: t('estimateQuote.intoOrder', { order }), submitLabel: t('estimateQuote.submitIntoOrder') },
    EXISTING_ESTIMATE: {
      hint: t('estimateQuote.opensExisting', { order, number }),
      submitLabel: t('estimateQuote.submitOpen'),
    },
    ORDER_CONFLICT: { hint: '', submitLabel: t('estimateQuote.submit') },
  }
  const view = target ? views[target] : { hint: '', submitLabel: t('estimateQuote.submit') }
  return {
    ...view,
    checking: query.isLoading,
    blockedReason: target === 'ORDER_CONFLICT' ? t('estimateQuote.orderConflict', { order }) : '',
  }
}
