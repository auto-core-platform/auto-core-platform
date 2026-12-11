import { useTranslation } from 'react-i18next'

/** Names the site of an open §57a order that is not at the active site (nothing to open from here). */
export function PickerlOpenOrderOtherSiteNote({
  order,
}: {
  order?: { order_number: string; site_name?: string | null; is_active_site?: boolean } | null
}) {
  const { t } = useTranslation('vehicles')
  if (!order || order.is_active_site !== false) return null
  return (
    <p className='text-xs text-muted-foreground' data-testid='pickerl-open-order-other-site'>
      {t('pickerlSection.openOrderOtherSite', { orderNumber: order.order_number, site: order.site_name ?? '' })}
    </p>
  )
}
