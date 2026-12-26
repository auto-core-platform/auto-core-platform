import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateDownPayment, type DownPaymentSource } from '@/api/down-payments'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { readAmount } from '@/lib/amount-input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'

/** Which of the two fields is filled; both or neither is no request. */
function requestOf(amount: string, percent: string) {
  if (amount.trim() && percent.trim()) return null
  if (amount.trim()) {
    const value = readAmount(amount)
    return value && value > 0 ? { amount: value } : null
  }
  const value = readAmount(percent)
  return value && value > 0 && value <= 100 ? { percent: value } : null
}

type DownPaymentFormProps = {
  source: DownPaymentSource
  /** Deposit already received on the vehicle reservation; empty fields take it over. */
  heldDeposit?: string | null
  onDone: () => void
}

function DownPaymentForm({ source, heldDeposit, onDone }: DownPaymentFormProps) {
  const { t } = useTranslation('sales')
  const [amount, setAmount] = useState('')
  const [percent, setPercent] = useState('')
  const create = useCreateDownPayment(source)
  const takesDeposit = Boolean(heldDeposit) && !amount.trim() && !percent.trim()
  const request = takesDeposit ? {} : requestOf(amount, percent)
  const reason = request ? null : t('downPayments.reason')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (request && !create.isPending) create.mutate(request, { onSuccess: onDone })
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      {heldDeposit ? (
        <p className="text-sm text-muted-foreground">
          {t('downPayments.depositHint', { amount: formatCurrency(Number(heldDeposit)) })}
        </p>
      ) : null}
      <div className="space-y-1">
        <Label htmlFor="down-payment-amount">{t('downPayments.amount')}</Label>
        <MoneyInput id="down-payment-amount" value={amount} onValueChange={setAmount} className="min-h-11" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="down-payment-percent">{t('downPayments.percent')}</Label>
        <Input
          id="down-payment-percent"
          inputMode="decimal"
          value={percent}
          onChange={(event) => setPercent(event.target.value)}
          className="min-h-11"
        />
      </div>
      {create.error ? (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(create.error, t('downPayments.createFailed'))}
        </p>
      ) : null}
      <DialogFooter className="flex-col items-stretch gap-1 sm:flex-col">
        <Button
          type="submit"
          className="min-h-11"
          disabled={!request || create.isPending}
          aria-describedby={disabledReasonDescribedBy('down-payment-reason', reason)}
        >
          {takesDeposit ? t('downPayments.takeDeposit') : t('downPayments.create')}
        </Button>
        <DisabledReason id="down-payment-reason" reason={reason} />
      </DialogFooter>
    </form>
  )
}

export function DownPaymentDialog({ open, onClose, ...form }: Omit<DownPaymentFormProps, 'onDone'> & { open: boolean; onClose: () => void }) {
  const { t } = useTranslation('sales')
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('downPayments.request')}</DialogTitle>
        </DialogHeader>
        <DownPaymentForm {...form} onDone={onClose} />
      </DialogContent>
    </Dialog>
  )
}
