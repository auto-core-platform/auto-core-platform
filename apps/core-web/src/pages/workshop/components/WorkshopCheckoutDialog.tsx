import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { invoiceKeys } from '@/api/sales'
import { workshopKeys } from '@/api/workshop/keys'
import type { WorkshopOrderCheckout } from '@/api/workshop-order-checkout'
import { CheckoutDialog } from '@/components/checkout/CheckoutDialog'
import { REGISTER_DIALOG_CLASS } from '@/components/finance/register-payment/RegisterPaymentDialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import type { WorkshopOrderCheckoutStep } from '../hooks/useWorkshopOrderCheckout'
import { DiscountTakeoverLine } from './DiscountTakeoverLine'

/** The discount taken over, what stays a draft, and what has to be solved before the confirmation. */
function CheckoutNotice({ preview }: { preview: WorkshopOrderCheckout }) {
  const { t } = useTranslation(['workshop', 'enums'])
  return (
    <>
      {preview.discountTakeover ? <DiscountTakeoverLine takeover={preview.discountTakeover} /> : null}
      {preview.openDrafts.length > 0 ? (
        <ul className="text-sm text-muted-foreground" data-testid="checkout-open-drafts">
          {preview.openDrafts.map((draft) => (
            <li key={draft.costBearer}>
              {t('workshop:checkoutPay.staysDraft', {
                bearer: t(`enums:costBearer.${draft.costBearer}`),
                amount: formatCurrency(Number(draft.gross)),
              })}
            </li>
          ))}
        </ul>
      ) : null}
      {preview.blockers.length > 0 ? (
        <ul role="alert" className="space-y-1 text-sm text-destructive" data-testid="checkout-blockers">
          {preview.blockers.map((blocker) => (
            <li key={blocker}>{t(`workshop:checkoutPay.blocker.${blocker}`)}</li>
          ))}
        </ul>
      ) : null}
    </>
  )
}

/** The last step; never ticked beforehand. */
function HandoverChoice({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useTranslation('workshop')
  const id = useId()
  return (
    <div className="flex min-h-11 items-center gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor={id} className="flex min-h-11 flex-1 items-center">{t('handover.action')}</Label>
    </div>
  )
}

/** "Abschließen": the customer pays nothing, so there is no payment part. */
function CloseDialog({ step, preview }: { step: WorkshopOrderCheckoutStep; preview: WorkshopOrderCheckout }) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const reasonId = useId()
  const [handOver, setHandOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reason = preview.blockers.length > 0 ? t('checkoutPay.solveFirst') : null

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await step.finishWithoutPayment()
      if (handOver) step.handOver()
      step.close()
    } catch (failure) {
      setError(getErrorMessage(failure, t('checkoutPay.failed')))
    } finally {
      setBusy(false)
      for (const queryKey of [invoiceKeys.all, workshopKeys.all]) void queryClient.invalidateQueries({ queryKey })
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) step.close()
      }}
    >
      <DialogContent className={REGISTER_DIALOG_CLASS} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('checkoutPay.close')}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            if (!reason) void confirm()
          }}
        >
          <CheckoutNotice preview={preview} />
          {step.mayHandOver ? <HandoverChoice checked={handOver} onChange={setHandOver} /> : null}
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter className="flex-col gap-1 sm:flex-col sm:space-x-0">
            <Button
              type="submit"
              className="min-h-11"
              disabled={Boolean(reason) || busy}
              aria-busy={busy}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            >
              {t('checkoutPay.close')}
            </Button>
            <DisabledReason id={reasonId} reason={reason} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PayDialog({ step, opened }: {
  step: WorkshopOrderCheckoutStep
  opened: Extract<NonNullable<WorkshopOrderCheckoutStep['opened']>, { mode: 'pay' }>
}) {
  const { t } = useTranslation('workshop')
  const [handOver, setHandOver] = useState(false)
  const { preview, issued } = opened
  const invoice = preview.invoice
  return (
    <CheckoutDialog
      siteId={preview.siteId}
      summary={preview}
      issuedInvoice={issued && invoice ? { id: invoice.id, number: invoice.number ?? '', outstanding: preview.amountToPay } : null}
      issueInvoice={step.issueInvoice}
      onClose={step.close}
      notice={<CheckoutNotice preview={preview} />}
      blockedReason={preview.blockers.length > 0 ? t('checkoutPay.solveFirst') : null}
      afterPayment={step.mayHandOver ? <HandoverChoice checked={handOver} onChange={setHandOver} /> : null}
      onDone={() => {
        if (handOver) step.handOver()
      }}
    />
  )
}

/** The dialog of "Abrechnen und kassieren". It belongs to the page: the money it takes makes its button go. */
export function WorkshopCheckoutDialog({ step }: { step: WorkshopOrderCheckoutStep }) {
  const { opened } = step
  if (!opened) return null
  return opened.mode === 'pay' ? (
    <PayDialog step={step} opened={opened} />
  ) : (
    <CloseDialog step={step} preview={opened.preview} />
  )
}
