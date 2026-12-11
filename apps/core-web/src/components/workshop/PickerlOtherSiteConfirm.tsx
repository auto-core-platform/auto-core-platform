import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { OtherSitePickerlOrder } from '@/features/workshop/intake-form'

/** Asks before a second §57a order is created for a vehicle that has one open at another site. */
export function PickerlOtherSiteConfirm({
  order,
  vehicleId,
  pending,
  onConfirm,
}: {
  order: OtherSitePickerlOrder | null
  vehicleId?: string
  pending: boolean
  onConfirm: () => void
}) {
  const { t } = useTranslation('workshop')
  if (!order || order.vehicleId !== vehicleId) return null
  return (
    <Alert data-testid="pickerl-other-site-confirm">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {t('orderIntake.pickerlOtherSite', { orderNumber: order.orderNumber, site: order.siteName })}
        </span>
        <Button type="button" size="sm" className="max-sm:min-h-11" disabled={pending} onClick={onConfirm}>
          {t('orderIntake.pickerlOtherSiteConfirm')}
        </Button>
      </AlertDescription>
    </Alert>
  )
}
