import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  printRegisterReceipt,
  registerPaymentKeys,
  useOfferRegisterReceipt,
  type ReceiptFormat,
  type ReceiptOffer,
  type RegisterPayment,
} from '@/api/register-payments'
import { SettlementReceiptQr } from '@/components/finance/SettlementReceiptQr'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { openDocumentInNewTab } from '@/lib/open-document'

type Props = {
  siteId: string
  payment: RegisterPayment
  customerEmail: string | null
  onDone: () => void
  /** The step may be left: a receipt was printed or offered, or the printer is reported broken. */
  onFinishable: () => void
}

/** AUT-4489: every payment has a receipt; it is printed or offered before the step can be finished. */
export function RegisterReceiptStep({ siteId, payment, customerEmail, onDone, onFinishable }: Props) {
  const { t } = useTranslation('finance')
  const ids = { consent: useId(), reason: useId(), disabled: useId() }
  const queryClient = useQueryClient()
  const offer = useOfferRegisterReceipt(siteId)
  const [consent, setConsent] = useState(false)
  const [printed, setPrinted] = useState(payment.printed)
  const [offered, setOffered] = useState(payment.receiptOffered)
  const [showQr, setShowQr] = useState(false)
  const [printerReason, setPrinterReason] = useState<string | null>(null)

  const finishable = () => {
    setOffered(true)
    onFinishable()
  }

  const print = async (format: ReceiptFormat) => {
    try {
      await openDocumentInNewTab(() => printRegisterReceipt(siteId, payment.id, format), `Beleg-${payment.number}.pdf`)
    } catch (error) {
      toast.error(getErrorMessage(error, t('register.receipt.printFailed')))
      return
    }
    setPrinted(true)
    finishable()
    void queryClient.invalidateQueries({ queryKey: registerPaymentKeys.all })
  }

  const record = async (input: ReceiptOffer, after: () => void) => {
    try {
      await offer.mutateAsync({ movementId: payment.id, offer: input })
    } catch (error) {
      toast.error(getErrorMessage(error, t('register.failed')))
      return
    }
    after()
    finishable()
  }

  const reason = offered ? null : t('register.disabled.receipt')
  const busy = offer.isPending

  return (
    <div className="space-y-3">
      <p className="text-2xl font-semibold tabular-nums">{formatCurrency(Number(payment.total))}</p>
      {payment.change ? (
        <p className="text-lg font-medium tabular-nums">
          {t('register.change', { amount: formatCurrency(Number(payment.change)) })}
        </p>
      ) : null}
      {payment.state === 'UNSIGNED_TSE_FAILURE' ? (
        <p className="text-sm font-medium text-warning">{t('register.receipt.unsigned')}</p>
      ) : null}
      {payment.testEnvironment ? <p className="text-sm font-medium text-warning">{t('register.test')}</p> : null}
      <label htmlFor={ids.consent} className="flex min-h-11 items-center gap-2 text-sm">
        <Checkbox id={ids.consent} checked={consent} onCheckedChange={(value) => setConsent(value === true)} />
        {t('register.receipt.consent')}
      </label>
      {showQr && payment.qrCodeData ? <SettlementReceiptQr data={payment.qrCodeData} size={220} /> : null}
      {printerReason !== null ? (
        <div className="space-y-1">
          <Label htmlFor={ids.reason}>{t('register.receipt.printerReason')}</Label>
          <Input
            id={ids.reason}
            className="min-h-11"
            maxLength={200}
            value={printerReason}
            onChange={(event) => setPrinterReason(event.target.value)}
          />
        </div>
      ) : null}
      <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void print('THERMAL')}>
            {t('register.receipt.printThermal')}
          </Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void print('A4')}>
            {t('register.receipt.printA4')}
          </Button>
          {payment.qrCodeData ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={!consent || busy}
              onClick={() => void record({ kind: 'SCREEN', consent }, () => setShowQr(true))}
            >
              {t('register.receipt.screen')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={!consent || !customerEmail || busy}
            onClick={() =>
              void record({ kind: 'EMAIL', consent }, () => toast.success(t('register.receipt.emailSent')))
            }
          >
            {t('register.receipt.email')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            disabled={!printed || busy}
            onClick={() => void record({ kind: 'NOT_TAKEN' }, onDone)}
          >
            {t('register.receipt.notTaken')}
          </Button>
          {printerReason === null ? (
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setPrinterReason('')}>
              {t('register.receipt.printerBroken')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={!printerReason.trim() || busy}
              onClick={() =>
                void record({ kind: 'PRINTER_BROKEN', reason: printerReason.trim() }, () => setPrinterReason(null))
              }
            >
              {t('register.receipt.reportPrinter')}
            </Button>
          )}
        </div>
        {customerEmail ? null : <p className="text-xs text-muted-foreground">{t('register.receipt.noEmail')}</p>}
        <Button
          type="button"
          className="min-h-11"
          disabled={!offered}
          aria-describedby={disabledReasonDescribedBy(ids.disabled, reason)}
          onClick={onDone}
        >
          {t('register.receipt.done')}
        </Button>
        <DisabledReason id={ids.disabled} reason={reason} />
      </DialogFooter>
    </div>
  )
}
