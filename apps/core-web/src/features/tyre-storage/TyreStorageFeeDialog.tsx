import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useBillTyreStorageFee, useTyreStorageSettings, type TyreSet } from '@/api/tyre-storage'
import { buildWorkshopIntakePrefillHref } from '@/components/global-search/workshop-intake-prefill'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { WorkshopOrderPicker } from '@/components/workshop/WorkshopOrderPicker'
import { getErrorMessage } from '@/lib/error-utils'

import { useStorageFeeAmountLabel } from './StorageFeeOption'

/** AUT-4159: put a forgotten or new-season storage fee on an open order, without a new check-in. */
export function TyreStorageFeeDialog({ tyreSet, onClose }: { tyreSet: TyreSet; onClose: () => void }) {
  const { t } = useTranslation('inventory')
  const { data: settings } = useTyreStorageSettings()
  const billFee = useBillTyreStorageFee()
  const [orderId, setOrderId] = useState('')
  const reason = orderId ? null : t('tyreStorage.fee.orderReason')
  const amount = useStorageFeeAmountLabel(orderId, settings?.storageFeeCents)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    try {
      await billFee.mutateAsync({ id: tyreSet.id, workshopOrderId: orderId })
      toast.success(t('tyreStorage.fee.billed'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('tyreStorage.fee.failed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent>
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>{t('tyreStorage.fee.bill')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {tyreSet.label} · {tyreSet.number}
            {amount === null ? null : ` · ${amount}`}
          </p>
          <div className="space-y-2">
            <Label htmlFor="tyre-fee-order" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.fee.order')}</Label>
            <WorkshopOrderPicker id="tyre-fee-order" ariaLabel={t('tyreStorage.fee.order')} required
              vehicleId={tyreSet.vehicleId} customerId={tyreSet.customerId} value={orderId} onChange={setOrderId} />
            <Button variant="link" className="min-h-11 px-0" asChild>
              <Link to={buildWorkshopIntakePrefillHref({ vehicleId: tyreSet.vehicleId ?? undefined, customerId: tyreSet.customerId })}>
                {t('tyreStorage.fee.newOrder')}
              </Link>
            </Button>
          </div>
          <DialogFooter>
            {/* One box, so the reason stays under the button where the phone footer reverses its children. */}
            <div className="flex flex-col gap-1 sm:items-end">
              <Button type="submit" className="min-h-11" disabled={Boolean(reason) || billFee.isPending}
                aria-describedby={disabledReasonDescribedBy('tyre-fee-reason', reason)}>
                {t('tyreStorage.fee.submit')}
              </Button>
              <DisabledReason id="tyre-fee-reason" reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
