import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetActiveSite } from '@/api/sites'
import { getErrorMessage } from '@/lib/error-utils'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

export type OtherSiteOrder = { id: string; order_number: string; site_id?: string | null; site_name?: string | null }

/** Asks before the active site is switched to the site where the §57a order lives. */
export function PickerlOtherSiteOrderDialog({
  order,
  pending,
  onConfirm,
  onCancel,
}: {
  order: OtherSiteOrder | null
  pending: boolean
  onConfirm: (order: OtherSiteOrder) => void
  onCancel: () => void
}) {
  const { t } = useTranslation('vehicles')
  return (
    <AlertDialog open={order !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('pickerlDue.switchSite.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('pickerlDue.switchSite.description', {
              orderNumber: order?.order_number ?? '',
              site: order?.site_name ?? '',
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="max-sm:gap-2">
          <AlertDialogCancel className="max-sm:min-h-11">{t('pickerlDue.switchSite.cancel')}</AlertDialogCancel>
          <Button className="max-sm:min-h-11" disabled={pending || !order} onClick={() => order && onConfirm(order)}>
            {t('pickerlDue.switchSite.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Opens a §57a order: directly at the active site, otherwise after the advisor confirmed the site switch. */
export function useOpenPickerlOrder() {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const setActiveSite = useSetActiveSite()
  const [switchOrder, setSwitchOrder] = useState<OtherSiteOrder | null>(null)

  const request = useCallback(
    (order: OtherSiteOrder & { is_active_site?: boolean }) => {
      if (order.is_active_site === false && order.site_id) setSwitchOrder(order)
      else navigate(`/workshop/orders/${order.id}`)
    },
    [navigate],
  )
  const confirm = (order: OtherSiteOrder) => {
    setActiveSite
      .mutateAsync(order.site_id ?? null)
      .then(() => {
        setSwitchOrder(null)
        navigate(`/workshop/orders/${order.id}`)
      })
      .catch((error: unknown) => toast.error(getErrorMessage(error, t('pickerlDue.switchSite.failed'))))
  }

  return { switchOrder, pending: setActiveSite.isPending, request, confirm, cancel: () => setSwitchOrder(null) }
}
