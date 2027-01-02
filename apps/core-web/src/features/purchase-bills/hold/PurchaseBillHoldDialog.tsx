import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetPurchaseInvoiceHold, type PurchaseInvoiceHoldReason } from '@/api/purchase-invoice-hold'
import type { PurchaseInvoice } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { HOLD_REASONS, holdBlocker, holdInput, initialHoldValues, payableRest, type HoldFormValues } from './hold-form'

const SAVE_REASON_ID = 'hold-save-reason'

type Props = { invoice: PurchaseInvoice; onClose: () => void }

/** "Zahlung zurückhalten": reason, note, optionally only a part and a last day (AUT-4911). */
export function PurchaseBillHoldDialog({ invoice, onClose }: Props) {
  const { t } = useTranslation('finance')
  const mutation = useSetPurchaseInvoiceHold(invoice.id)
  const [values, setValues] = useState(() => initialHoldValues(invoice))
  const [dateInvalid, setDateInvalid] = useState(false)
  const openAmount = Number(invoice.open_amount)
  const today = formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE)
  const blocker = holdBlocker(values, openAmount, today) ?? (dateInvalid ? 'dateInvalid' : null)
  const blockerText = blocker ? t(`purchaseBills.hold.errors.${blocker}`, { open: formatCurrency(openAmount) }) : null
  const rest = payableRest(values, openAmount)
  const noteRequired = values.reason === 'OTHER'
  const set = (patch: Partial<HoldFormValues>) => setValues((old) => ({ ...old, ...patch }))

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (blocker || mutation.isPending) return
    mutation.mutate(holdInput(values), {
      onSuccess: () => {
        toast.success(t('purchaseBills.hold.saved'))
        onClose()
      },
    })
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[425px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('purchaseBills.hold.title')}</DialogTitle>
          <p className="text-sm text-muted-foreground">
            {invoice.vendor_invoice_number} · {t('purchaseBills.payment.open', { amount: formatCurrency(openAmount) })}
          </p>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="hold-reason" className={REQUIRED_LABEL_CLASS}>
              {t('purchaseBills.hold.reason')}
            </Label>
            <Select value={values.reason} onValueChange={(reason) => set({ reason: reason as PurchaseInvoiceHoldReason })}>
              <SelectTrigger id="hold-reason" aria-required="true" className="w-full max-sm:min-h-11">
                <SelectValue placeholder={t('purchaseBills.hold.chooseReason')} />
              </SelectTrigger>
              <SelectContent>
                {HOLD_REASONS.map((reason) => (
                  <SelectItem key={reason} value={reason}>
                    {t(`purchaseBills.hold.reasons.${reason}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="hold-note" className={noteRequired ? REQUIRED_LABEL_CLASS : undefined}>
              {t('purchaseBills.hold.note')}
            </Label>
            <Textarea
              id="hold-note"
              rows={2}
              maxLength={500}
              aria-required={noteRequired}
              value={values.note}
              onChange={(event) => set({ note: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="hold-amount">{t('purchaseBills.hold.amount')}</Label>
            <MoneyInput
              id="hold-amount"
              className="max-sm:min-h-11"
              placeholder={t('purchaseBills.hold.wholeBill')}
              value={values.amount}
              onValueChange={(amount) => set({ amount })}
            />
            {rest === null ? null : (
              <p className="text-sm text-muted-foreground" role="status">
                {t('purchaseBills.hold.payable', { amount: formatCurrency(rest) })}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="hold-until">{t('purchaseBills.hold.until')}</Label>
            <DateField
              id="hold-until"
              minDate={today}
              value={values.until}
              onChange={(until) => set({ until })}
              onInvalidChange={setDateInvalid}
            />
          </div>
          {mutation.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {getErrorMessage(mutation.error, t('purchaseBills.hold.failed'))}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <Button
              type="submit"
              className="max-sm:min-h-11"
              disabled={blocker !== null || mutation.isPending}
              aria-busy={mutation.isPending}
              aria-describedby={disabledReasonDescribedBy(SAVE_REASON_ID, blockerText)}
            >
              {t('purchaseBills.hold.save')}
            </Button>
          </DialogFooter>
          <DisabledReason id={SAVE_REASON_ID} reason={blockerText} className="text-right" />
        </form>
      </DialogContent>
    </Dialog>
  )
}
