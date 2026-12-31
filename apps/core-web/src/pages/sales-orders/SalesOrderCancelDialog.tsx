import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCancelSalesOrder } from '@/api/sales-orders'
import { DOWN_PAYMENT_STALE_CODE, useDownPaymentCancel } from '@/components/down-payments/down-payment-cancel'
import type { SalesOrder } from '@/api/types'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { OnOrderParts } from '@/features/part-cancellations/OnOrderParts'
import { useOnOrderWish } from '@/features/part-cancellations/use-on-order-wish'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { getErrorCode } from '@/lib/error-utils'
import { flushOrderEdits } from './sales-order-edit-flush'

const REASON_MAX = 500

/** Mounted only while the dialog is open, so the reason starts empty each time. */
function SalesOrderCancelContent({ order, onClose }: { order: SalesOrder; onClose: () => void }) {
  const { t } = useTranslation('sales')
  const reasonId = useId()
  const reasonHintId = useId()
  const [reason, setReason] = useState('')
  const cancel = useCancelSalesOrder()
  const onOrder = useOnOrderWish({ salesOrderId: order.id }, true)
  const [submitting, setSubmitting] = useState(false)
  const [linesUnsaved, setLinesUnsaved] = useState(false)
  const downPayment = useDownPaymentCancel({ salesOrderId: order.id })
  const blockedReason = downPayment.blockedReason ?? (reason.trim() === '' ? t('orders.detail.cancel.reasonRequired') : null)

  const sendCancel = async () => {
    try {
      // Before the cancellation, so the parts department sees the wish with the entry.
      await onOrder.send(onOrder.parts)
      await cancel.mutateAsync({ orderId: order.id, reason: reason.trim(), ...downPayment.answer })
      toast.success(t('orders.detail.cancel.done'))
      onClose()
    } catch (error: unknown) {
      const code = getErrorCode(error)
      const invoiced = code === 'SALES_ORDER_HAS_INVOICE'
      toast.error(invoiced ? t('orders.detail.cancel.hasInvoice') : translateSalesApiError(t, error))
      // The order moved on: the reloaded page shows its invoice, handover or cancellation.
      if (invoiced || code === 'SALES_ORDER_CANCELLED' || code === 'SALES_ORDER_ALREADY_DELIVERED') onClose()
      if (code === DOWN_PAYMENT_STALE_CODE) await downPayment.reload()
    }
  }

  const submit = async () => {
    setSubmitting(true)
    // Pending line edits are saved first, so the cancelled order keeps what the customer wanted.
    const saved = await flushOrderEdits(order.id)
    setLinesUnsaved(!saved)
    if (saved) await sendCancel()
    setSubmitting(false)
  }

  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="sales-order-cancel-dialog">
      <DialogHeader>
        <div className="flex items-center gap-2">
          <DialogTitle>{t('orders.detail.cancel.title', { orderNumber: order.order_number })}</DialogTitle>
          <InfoHint label={t('orders.detail.cancel.hintLabel')}>{t('orders.detail.cancel.effect')}</InfoHint>
        </div>
      </DialogHeader>
      {downPayment.field}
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
        {linesUnsaved && (
          <p role="alert" className="text-sm text-destructive">
            {t('orders.detail.cancel.linesUnsaved')}
          </p>
        )}
      </div>
      <OnOrderParts parts={onOrder.parts} wish={onOrder.wish} onWishChange={onOrder.setWish} />
      <DialogFooter className="gap-2 max-sm:flex-col">
        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
          {t('orders.detail.cancel.back')}
        </Button>
        <div className="flex flex-col gap-1 sm:items-end">
          <SubmitButtonPending
            pending={submitting}
            label={t('orders.detail.cancel.submit')}
            className="max-sm:min-h-11"
            disabled={blockedReason !== null}
            describedBy={disabledReasonDescribedBy(reasonHintId, blockedReason)}
            onClick={submit}
          />
          <DisabledReason id={reasonHintId} reason={blockedReason} />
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
