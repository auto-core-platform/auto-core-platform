import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useDiscardEstimate, useDiscardEstimatePreview } from '@/api/workshop-estimate-draft'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import type { EstimateActionRecord } from '@/features/actions/estimate-row-actions'
import { getErrorMessage } from '@/lib/error-utils'

export type EstimateDialogTarget = Pick<EstimateActionRecord, 'version_id' | 'estimate_number'>

/** AUT-3893: "Entwurf verwerfen", with the question about the order that was only opened for it. */
export function DiscardEstimateDialog({ target, onClose }: { target: EstimateDialogTarget; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const preview = useDiscardEstimatePreview(target.version_id)
  const discard = useDiscardEstimate()
  const [cancelOrder, setCancelOrder] = useState(true)
  const offersCancel = preview.data?.orderCancellable === true
  const failure = discard.error ?? preview.error

  const confirm = () =>
    discard.mutate(
      { versionId: target.version_id, cancelEmptyOrder: offersCancel && cancelOrder },
      {
        onSuccess: (result) => {
          toast.success(
            t(result.orderCancelled ? 'estimateDiscard.doneWithOrder' : 'estimateDiscard.done', {
              number: target.estimate_number,
            }),
          )
          onClose()
        },
      },
    )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <div className="flex items-center justify-center gap-1 sm:justify-start">
            <DialogTitle>{t('estimateDiscard.title', { number: target.estimate_number })}</DialogTitle>
            <InfoHint label={t('estimateDiscard.infoLabel')}>{t('estimateDiscard.info')}</InfoHint>
          </div>
        </DialogHeader>
        {offersCancel ? (
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id="estimate-discard-cancel-order"
              checked={cancelOrder}
              onCheckedChange={(checked) => setCancelOrder(checked === true)}
            />
            <Label htmlFor="estimate-discard-cancel-order">
              {t('estimateDiscard.cancelOrder', { order: preview.data?.orderNumber })}
            </Label>
          </div>
        ) : null}
        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {getErrorMessage(failure, t('estimateDiscard.failed'))}
          </p>
        ) : null}
        <DialogFooter className="gap-2 max-sm:flex-col-reverse">
          <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
            {t('estimateDiscard.keep')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="max-sm:min-h-11"
            disabled={!preview.data || discard.isPending}
            onClick={confirm}
          >
            {t('estimateDiscard.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
