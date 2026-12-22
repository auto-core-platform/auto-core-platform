import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCancelSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { flushOrderEdits } from './sales-order-edit-flush'

const REASON_MAX = 500

/** Mounted only while the dialog is open, so the reason starts empty each time. */
function SalesOrderCancelContent({ order, onClose }: { order: SalesOrder; onClose: () => void }) {
  const { t } = useTranslation('sales')
  const reasonId = useId()
  const reasonHintId = useId()
  const [reason, setReason] = useState('')
  const cancel = useCancelSalesOrder()
  const missingReason = reason.trim() === '' ? t('orders.detail.cancel.reasonRequired') : null

  const submit = async () => {
    // Pending line edits are saved first, so the cancelled order keeps what the customer wanted.
    if (!(await flushOrderEdits(order.id))) return
    try {
      await cancel.mutateAsync({ orderId: order.id, reason: reason.trim() })
      toast.success(t('orders.detail.cancel.done'))
      onClose()
    } catch (error: unknown) {
      toast.error(translateSalesApiError(t, error))
    }
  }

  return (
    <DialogContent data-testid="sales-order-cancel-dialog">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          {t('orders.detail.cancel.title', { orderNumber: order.order_number })}
          <InfoHint label={t('orders.detail.cancel.hintLabel')}>{t('orders.detail.cancel.effect')}</InfoHint>
        </DialogTitle>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>
          {t('orders.detail.cancel.reasonLabel')}
        </Label>
        <Textarea
          id={reasonId}
          aria-required="true"
          maxLength={REASON_MAX}
          rows={3}
          className="max-sm:min-h-11"
          placeholder={t('orders.detail.cancel.reasonPlaceholder')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <DialogFooter className="gap-2 max-sm:flex-col">
        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
          {t('orders.detail.cancel.back')}
        </Button>
        <div className="flex flex-col gap-1 sm:items-end">
          <SubmitButtonPending
            pending={cancel.isPending}
            label={t('orders.detail.cancel.submit')}
            className="max-sm:min-h-11"
            disabled={missingReason !== null}
            describedBy={disabledReasonDescribedBy(reasonHintId, missingReason)}
            onClick={submit}
          />
          <DisabledReason id={reasonHintId} reason={missingReason} />
        </div>
      </DialogFooter>
    </DialogContent>
  )
}

/** Confirmation with a mandatory reason (AUT-3360). */
export function SalesOrderCancelDialog({
  open,
  onOpenChange,
  order,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  order: SalesOrder
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <SalesOrderCancelContent order={order} onClose={() => onOpenChange(false)} />}
    </Dialog>
  )
}
