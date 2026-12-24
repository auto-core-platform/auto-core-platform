import { MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'

/** Names the order's site when it is not the active one (AUT-3362): its stock is searched and booked there. */
export function SalesOrderSiteBadge({ siteId }: { siteId: string | null | undefined }) {
  const { t } = useTranslation('sales')
  const activeSiteId = useAuthSession().data?.activeSiteId
  const sites = useMySites()
  const name = sites.data?.find((site) => site.id === siteId)?.name
  if (!name || !activeSiteId || siteId === activeSiteId) return null

  return (
    <span data-testid="sales-order-site-badge" className="inline-flex items-center gap-1 text-sm font-medium">
      <MapPin aria-hidden="true" className="size-4 shrink-0" />
      {t('orders.detail.site', { name })}
    </span>
  )
}
