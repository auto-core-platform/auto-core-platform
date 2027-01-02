import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWaiveRepairOrder } from '@/api/workshop-repair-order'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/error-utils'

const REASON_ID = 'repair-order-waiver-blocked'

/** "Continue without signature": the reason is recorded on the order, then the blocked step repeats. */
export function RepairOrderWaiverDialog({
  orderId,
  onClose,
  onRecorded,
}: {
  orderId: string
  onClose: () => void
  onRecorded?: () => void
}) {
  const { t } = useTranslation('workshop')
  const allowed = can(useAccess(), 'workshop.check_in.complete')
  const waive = useWaiveRepairOrder(orderId)
  const [reason, setReason] = useState('')
  const blocked = reason.trim() ? null : t('repairOrder.waiver.missing')

  async function confirm() {
    try {
      await waive.mutateAsync(reason.trim())
      toast.success(t('repairOrder.waiver.saved'))
      onClose()
      onRecorded?.()
    } catch (error) {
      toast.error(getErrorMessage(error, t('repairOrder.waiver.failed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('repairOrder.waiver.title')}</DialogTitle>
        </DialogHeader>
        {allowed ? (
          <div className="space-y-2">
            <Label htmlFor="repair-order-waiver-reason">{t('repairOrder.waiver.reason')} *</Label>
            <Textarea
              id="repair-order-waiver-reason"
              rows={3}
              maxLength={500}
              aria-required="true"
              placeholder={t('repairOrder.waiver.placeholder')}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        ) : (
          <p className="text-sm">{t('repairOrder.waiver.office')}</p>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" className="min-h-11" onClick={onClose}>
            {t('repairOrder.cancel')}
          </Button>
          {allowed ? (
            <div className="flex flex-col gap-1 sm:items-end">
              <Button
                className="min-h-11"
                disabled={Boolean(blocked) || waive.isPending}
                aria-describedby={disabledReasonDescribedBy(REASON_ID, blocked)}
                onClick={() => void confirm()}
              >
                {t('repairOrder.waiver.confirm')}
              </Button>
              <DisabledReason id={REASON_ID} reason={blocked} />
            </div>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
