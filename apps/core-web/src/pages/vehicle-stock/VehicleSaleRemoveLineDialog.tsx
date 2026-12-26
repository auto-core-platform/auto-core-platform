import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { InternalOrderResolution, VehicleSaleLine, VehicleSaleLineChange } from '@/api/vehicle-stock'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InternalOrderChoice } from './InternalOrderChoice'

/** Removing a position of an open internal order: off the order too, or it stays on the car. */
export function VehicleSaleRemoveLineDialog({
  line,
  pending,
  onSubmit,
  onClose,
}: {
  line: VehicleSaleLine
  pending: boolean
  onSubmit: (change: VehicleSaleLineChange) => void
  onClose: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const [resolution, setResolution] = useState<InternalOrderResolution | null>(null)
  const reason = resolution ? null : t('sale.lines.internalOrder.choose')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (resolution) onSubmit({ type: 'remove', lineId: line.id ?? '', internalOrder: resolution })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle className="break-words">{t('sale.lines.removeAria', { name: line.description })}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <InternalOrderChoice
            orderNumber={line.internal_order?.order_number ?? ''}
            value={resolution}
            onChange={setResolution}
          />
          <DialogFooter className="flex-col gap-1 sm:flex-col sm:items-end">
            <Button
              type="submit"
              variant="destructive"
              data-action-exempt="ui-state"
              className="max-sm:min-h-11"
              disabled={!resolution || pending}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            >
              {t('sale.lines.remove')}
            </Button>
            <DisabledReason id={reasonId} reason={reason} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
