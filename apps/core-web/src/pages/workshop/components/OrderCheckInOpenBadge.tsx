import { useTranslation } from 'react-i18next'
import { ClipboardCheck } from 'lucide-react'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'

/** Marks orders whose vehicle check-in (damage, keys, signature) is not completed yet. */
export function OrderCheckInOpenBadge({ orderId, enabled }: { orderId: string; enabled: boolean }) {
  const { t } = useTranslation('workshop')
  const { data, isSuccess } = useWorkshopCheckIn(orderId, enabled)
  if (!enabled || !isSuccess || data?.status === 'COMPLETED') return null

  return (
    <p
      data-testid="order-check-in-open"
      className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-warning"
    >
      <ClipboardCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{t('orderHeader.checkInOpen')}</span>
    </p>
  )
}
