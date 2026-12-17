import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ClipboardCheck } from 'lucide-react'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'

/**
 * Row of the "Auftragsinfo" card for an order whose vehicle check-in (damage, keys, signature) is not completed yet:
 * "Fahrzeugannahme: Offen" with a link to it. The header's next-step line points to the same check-in (AUT-2719,
 * AUT-2721); once work has started the footer offers billing, so this link stays a way to finish the check-in.
 */
export function OrderCheckInOpenBadge({ orderId, checkInHref }: { orderId: string; checkInHref: string | null }) {
  const enabled = Boolean(checkInHref)
  const { t } = useTranslation('workshop')
  const { data, isSuccess } = useWorkshopCheckIn(orderId, enabled)
  if (!enabled || !isSuccess || data?.status === 'COMPLETED') return null

  return (
    <div data-testid="order-check-in-open">
      <div className="mb-1 text-muted-foreground">{t('orderHeader.checkIn.label')}</div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
        <span className="inline-flex items-center gap-1.5 text-warning">
          <ClipboardCheck className="h-4 w-4 shrink-0" aria-hidden />
          {t('orderHeader.checkIn.open')}
        </span>
        <Link
          to={checkInHref ?? ''}
          className="inline-flex min-h-11 items-center rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
        >
          {t('orderHeader.checkIn.continue')}
        </Link>
      </div>
    </div>
  )
}
