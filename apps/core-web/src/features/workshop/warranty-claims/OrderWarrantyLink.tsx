import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { useWarrantyClaims } from '@/api/warranty-claims'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useSiteDay } from '@/hooks/use-site-day'
import { summarizeOrderClaims } from './warranty-claim-deadlines'

/** AUT-4231: the way to the claims of an order, saying where they stand. */
export function OrderWarrantyLink({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  // Without the right to read claims nothing is asked, so the page causes no refused request.
  const claims = useWarrantyClaims(can(access, 'warranty_claim.read') ? orderId : '')
  const today = useSiteDay()
  const summary = summarizeOrderClaims(claims.data?.data ?? [], today)
  return (
    <Link
      to={`/workshop/orders/${orderId}/garantie-kulanz`}
      className="flex min-h-11 items-center justify-between gap-2 rounded-xl border bg-card px-4 py-2 text-sm font-semibold hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {t('orderPage.warranty')}
        {summary ? (
          <>
            <StatusBadge status={summary.status} label={t(`warranty.statusFilter.${summary.status}`)} />
            {summary.more > 0 ? <span className="font-normal text-muted-foreground">+{summary.more}</span> : null}
            {summary.overdue ? <span className="text-destructive">{t('warrantyOverview.overdue')}</span> : null}
          </>
        ) : null}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  )
}
