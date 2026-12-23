import { useTranslation } from 'react-i18next'
import type { BoardOrder } from '@/api/workshop'
import { type WaitingReason, waitingReasonsOf } from '@/pages/workshop/workshop-board-model'

/** "Grund: KVA ausstehend · Teile fehlen": why the card sits in the waiting lane (AUT-3746). */
export function WaitingReasonLine({ order, show = false }: { order: BoardOrder; show?: boolean }) {
  const { t } = useTranslation('workshop')
  const labels: Record<WaitingReason, string> = {
    estimatePending: t('orderCard.waitingReasons.estimatePending'),
    partsMissing: t('orderCard.waitingReasons.partsMissing'),
    pausedParts: t('orderCard.waitingReasons.pausedParts'),
    pausedCustomer: t('orderCard.waitingReasons.pausedCustomer'),
  }
  const reasons = show ? waitingReasonsOf(order) : []
  if (reasons.length === 0) return null
  return (
    <p data-testid={`order-card-waiting-reason-${order.id}`} className="text-xs font-medium text-foreground break-words mt-1">
      {t('orderCard.waitingReason', { reasons: reasons.map((reason) => labels[reason]).join(' · ') })}
    </p>
  )
}
