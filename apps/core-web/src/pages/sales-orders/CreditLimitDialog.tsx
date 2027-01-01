import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAdvanceSalesOrderStatus, useCreateInvoiceFromOrder } from '@/api/sales-orders'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { requestInvoiceDraftEditorNavigation } from '@/pages/sales/invoice-draft-editor-navigation'
import { dismissCreditLimitWarning, setCreditLimitWarning, useCreditLimitWarning, type CreditLimitWarning } from '@/features/credit-limit/credit-limit-warning-store'

const REASON_MAX = 500

function AmountRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium tabular-nums">{value}</dd>
    </div>
  )
}

/** Mounted only while a warning is open, so the reason starts empty each time. */
function CreditLimitContent({ warning, onClose }: { warning: CreditLimitWarning; onClose: () => void }) {
  const { t } = useTranslation('sales')
  const reasonId = useId()
  const reasonHintId = useId()
  const [reason, setReason] = useState('')
  const advance = useAdvanceSalesOrderStatus()
  const createInvoice = useCreateInvoiceFromOrder()
  const missingReason = reason.trim() === '' ? t('orders.creditLimit.reasonRequired') : null
  const payers = warning.payers ?? [warning]

  /** Repeats the refused step with the reason. */
  const goOn = async () => {
    const { orderId, status, partial } = warning
    const creditLimitReason = reason.trim()
    if (status) {
      await advance.mutateAsync({ orderId, status, creditLimitReason })
      toast.success(t('orders.detail.advance.done'))
    } else {
      const invoice = await createInvoice.mutateAsync({ orderId, creditLimitReason, partial })
      toast.success(t('orders.detail.invoiceDraftCreated'))
      requestInvoiceDraftEditorNavigation(invoice.id)
    }
  }

  const submit = async () => {
    if (warning.answer) {
      // AUT-4907: the caller repeats its own request with the reason and reports its failure.
      setCreditLimitWarning(null)
      warning.answer(reason.trim())
      return
    }
    try {
      await goOn()
      onClose()
    } catch (error: unknown) {
      toast.error(translateSalesApiError(t, error, 'errors.generic'))
      return
    }
    await warning.onDone?.()
  }

  return (
    <DialogContent data-testid="credit-limit-dialog">
      <DialogHeader>
        <DialogTitle>{t('orders.creditLimit.title')}</DialogTitle>
      </DialogHeader>
      {payers.map((payer, index) => (
        <dl key={index} className="space-y-1 text-sm">
          {'payerName' in payer && payer.payerName && <AmountRow label={t('orders.creditLimit.payer')} value={payer.payerName} />}
          <AmountRow label={t('orders.creditLimit.limit')} value={payer.limit} />
          <AmountRow label={t('orders.creditLimit.used')} value={payer.used} />
          <AmountRow label={t('orders.creditLimit.document')} value={payer.documentAmount} />
        </dl>
      ))}
      <div className="space-y-2">
        <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>
          {t('orders.creditLimit.reasonLabel')}
        </Label>
        <Textarea
          id={reasonId}
          aria-required="true"
          maxLength={REASON_MAX}
          rows={2}
          className="max-sm:min-h-11"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <DialogFooter className="gap-2 max-sm:flex-col">
        <Button type="button" variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={onClose}>
          {t('orders.creditLimit.back')}
        </Button>
        <div className="flex flex-col gap-1 sm:items-end">
          <SubmitButtonPending
            pending={advance.isPending || createInvoice.isPending}
            label={t('orders.creditLimit.submit')}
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

/** AUT-4520: a warning, not a block. The user goes on with a reason, which the server logs. */
export function CreditLimitDialog() {
  const warning = useCreditLimitWarning()
  const close = dismissCreditLimitWarning
  return (
    <Dialog open={warning !== null} onOpenChange={(open) => !open && close()}>
      {warning && <CreditLimitContent warning={warning} onClose={close} />}
    </Dialog>
  )
}
