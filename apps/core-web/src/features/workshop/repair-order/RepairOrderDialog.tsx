import { useTranslation } from 'react-i18next'

import type { RepairOrderDraft } from '@/api/workshop-repair-order'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { CheckInSignaturePad } from '@/features/workshop/check-in/CheckInSignaturePad'
import { RepairOrderFields } from './RepairOrderFields'
import { RepairOrderSummary } from './RepairOrderSummary'
import type { RepairOrderEntry } from './repair-order-param'
import { useRepairOrderSubmit } from './use-repair-order-submit'

const REASON_ID = 'repair-order-sign-reason'

/** AUT-4909: the repair order on the same tablet as the check-in; paper stays possible. */
export function RepairOrderDialog(props: {
  orderId: string
  orderNumber: string
  draft: RepairOrderDraft
  entry: RepairOrderEntry
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const { draft, onClose } = props
  const dialog = useRepairOrderSubmit(props)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent fullScreenOnPhone className="max-h-[92svh] max-w-2xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('repairOrder.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <RepairOrderSummary draft={draft} />
          <RepairOrderFields draft={draft} form={dialog.form} set={dialog.set} />
          <CheckInSignaturePad
            readOnly={false}
            signedByName={dialog.form.name}
            onSignedByNameChange={(name) => dialog.set({ name })}
            acknowledged={false}
            onAcknowledgedChange={() => undefined}
            padRef={dialog.padRef}
            onInkChange={dialog.setHasInk}
            intro={<h3 className="text-sm font-medium">{t('repairOrder.signatureTitle')}</h3>}
          />
        </div>
        <DialogFooter className="gap-2 sm:items-start">
          <div className="flex gap-2">
            <Button variant="ghost" className="min-h-11 flex-1" onClick={onClose}>
              {t('repairOrder.later')}
            </Button>
            <Button
              variant="outline"
              className="min-h-11 flex-1"
              disabled={!dialog.canPrint || dialog.busy}
              aria-describedby={dialog.canPrint ? undefined : disabledReasonDescribedBy(REASON_ID, dialog.reason)}
              onClick={() => void dialog.printSheet()}
            >
              {t('repairOrder.print')}
            </Button>
          </div>
          <div className="flex flex-col gap-1 sm:items-end">
            <Button
              className="min-h-11"
              disabled={Boolean(dialog.reason) || dialog.busy}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, dialog.reason)}
              onClick={() => void dialog.submit()}
            >
              {t('repairOrder.sign')}
            </Button>
            <DisabledReason id={REASON_ID} reason={dialog.reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
