import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ClipboardCheck } from 'lucide-react'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'

/**
 * Marks orders whose vehicle check-in (damage, keys, signature) is not completed yet and links to it. Once work has
 * started the footer offers billing, so this link is the way to finish the check-in (AUT-2719).
 */
export function OrderCheckInOpenBadge({ orderId, checkInHref }: { orderId: string; checkInHref: string | null }) {
  const enabled = Boolean(checkInHref)
  const { t } = useTranslation('workshop')
  const { data, isSuccess } = useWorkshopCheckIn(orderId, enabled)
  if (!enabled || !isSuccess || data?.status === 'COMPLETED') return null

  return (
    <Link
      to={checkInHref ?? ''}
      data-testid="order-check-in-open"
      className="inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-sm text-xs font-medium text-warning underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ClipboardCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{t('orderHeader.checkInOpen')}</span>
    </Link>
  )
}
