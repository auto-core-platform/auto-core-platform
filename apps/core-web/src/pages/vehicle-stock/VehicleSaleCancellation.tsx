import { useCallback, useId, useState, type RefObject } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useCancelVehicleSale,
  type InternalOrderResolution,
  type VehicleSale,
} from '@/api/vehicle-stock'
import type { VehicleSaleTradeInHandle } from '@/components/vehicle-stock/VehicleSaleTradeInSection'
import { DOWN_PAYMENT_STALE_CODE, useDownPaymentCancel } from '@/components/down-payments/down-payment-cancel'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { formatDate } from '@/lib/format'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { DepositResolutionField } from './deposit-fields'
import { InternalOrderChoice } from './InternalOrderChoice'
import { answerPatch, missingAnswer, NO_DEPOSIT_ANSWER, type DepositAnswer } from './stock-reservation'
import { openOrderNumber } from './vehicle-sale-lines'
import type { VehicleSaleDraft } from './useVehicleSaleAutosave'

const REASON_MAX = 500
const STALE_SALE_CODES = [
  'VEHICLE_SALE_NOT_DRAFT',
  'RESERVATION_DEPOSIT_RESOLUTION_REQUIRED',
  'RESERVATION_DEPOSIT_PAYBACK_METHOD_REQUIRED',
  'VEHICLE_SALE_INTERNAL_ORDER_DECISION_REQUIRED',
]

type Props = {
  sale: VehicleSale | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  draft: VehicleSaleDraft
  tradeInRef: RefObject<VehicleSaleTradeInHandle | null>
  /** Fetches the stored sale again. */
  reloadSale: () => Promise<boolean>
  /** Remounts the page, so that every field shows the sale as it is now. */
  onReload: () => void
}

/**
 * Waits for saves still running, so that none arrives after the cancellation. Sale facts still inside
 * the autosave window are dropped with the draft, a complete trade-in is saved first and removed with
 * it; a refused save does not block cancelling.
 */
async function settleSaves({ draft, tradeInRef }: Pick<Props, 'draft' | 'tradeInRef'>) {
  await draft.settlePendingSave().catch(() => undefined)
  await tradeInRef.current?.flush().catch(() => undefined)
}

/** What the dialog still needs before it can cancel. */
function cancelBlockReason(
  t: TFunction<'vehicleStock'>,
  {
    reason,
    deposit,
    answer,
    orderNumber,
    internalOrder,
  }: {
    reason: string
    deposit: string | null
    answer: DepositAnswer
    orderNumber: string | null
    internalOrder: InternalOrderResolution | null
  },
) {
  const missing = deposit ? missingAnswer(answer) : null
  if (missing) return t(`reservation.blocked.${missing}`)
  if (orderNumber && !internalOrder) return t('sale.lines.internalOrder.choose')
  return reason.trim() === '' ? t('sale.cancel.reasonRequired') : null
}

/** The answers the request needs beyond the reason. */
function cancelAnswers(
  deposit: string | null,
  answer: DepositAnswer,
  internalOrder: InternalOrderResolution | null,
) {
  return {
    ...(deposit ? answerPatch(answer) : {}),
    ...(internalOrder ? { internal_order_resolution: internalOrder } : {}),
  }
}

/** A deposit a down payment invoice took over is asked about there, not a second time (AUT-4689). */
function heldDeposit({ reservation_deposit: amount, reservation_deposit_held: held }: VehicleSale) {
  return held !== false && Number(amount ?? 0) > 0 ? String(amount) : null
}

/** Mounted only while the dialog is open, so the reason starts empty each time. */
function CancelContent({ sale, onOpenChange, reloadSale, onReload, ...saves }: Props & { sale: VehicleSale }) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const reasonHintId = useId()
  const [reason, setReason] = useState('')
  const [answer, setAnswer] = useState<DepositAnswer>(NO_DEPOSIT_ANSWER)
  const [internalOrder, setInternalOrder] = useState<InternalOrderResolution | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const cancel = useCancelVehicleSale()
  const deposit = heldDeposit(sale)
  const orderNumber = openOrderNumber(sale.lines)
  const downPayment = useDownPaymentCancel({ vehicleSaleId: sale.id })
  const blockedReason =
    downPayment.blockedReason ?? cancelBlockReason(t, { reason, deposit, answer, orderNumber, internalOrder })

  const finish = () => {
    onOpenChange(false)
    onReload()
  }

  const submit = async () => {
    setSubmitting(true)
    await settleSaves(saves)
    try {
      await cancel.mutateAsync({
        id: sale.id,
        reason: reason.trim(),
        ...cancelAnswers(deposit, answer, internalOrder),
        ...downPayment.answer,
      })
      toast.success(t('sale.cancel.done'))
      finish()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('sale.cancel.failed')))
      // The sale changed meanwhile (invoiced, cancelled, deposit recorded): the cached one is out of date.
      const code = getErrorCode(error)
      if (code && STALE_SALE_CODES.includes(code)) await reloadSale()
      if (code === DOWN_PAYMENT_STALE_CODE) await downPayment.reload()
      if (code === 'VEHICLE_SALE_NOT_DRAFT') finish()
      setSubmitting(false)
    }
  }

  return (
    <DialogContent data-testid="vehicle-sale-cancel-dialog">
      <DialogHeader>
        <div className="flex items-center gap-2">
          <DialogTitle>{t('sale.cancel.title', { saleNumber: sale.sale_number })}</DialogTitle>
          <InfoHint label={t('sale.cancel.hintLabel')}>{t('sale.cancel.effect')}</InfoHint>
        </div>
      </DialogHeader>
      {deposit ? (
        <div data-testid="vehicle-sale-cancel-deposit">
          <DepositResolutionField amount={deposit} value={answer} onChange={setAnswer} />
        </div>
      ) : null}
      {downPayment.field}
      {orderNumber ? (
        <InternalOrderChoice orderNumber={orderNumber} value={internalOrder} onChange={setInternalOrder} />
      ) : null}
      <div className="space-y-2">
        <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>
          {t('sale.cancel.reasonLabel')}
        </Label>
        <Textarea
          id={reasonId}
          aria-required="true"
          maxLength={REASON_MAX}
          rows={3}
          className="max-sm:min-h-11"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <DialogFooter className="gap-2 max-sm:flex-col">
        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
          {t('sale.cancel.back')}
        </Button>
        <div className="flex flex-col gap-1 sm:items-end">
          <SubmitButtonPending
            pending={submitting}
            label={t('sale.cancel.submit')}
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

/** The API's prefix for a draft that another sale of the car closed (AUT-3581). */
const SOLD_ELSEWHERE_PREFIX = 'VEHICLE_SOLD:'

function cancelReason(t: TFunction<'vehicleStock'>, reason: string) {
  return reason.startsWith(SOLD_ELSEWHERE_PREFIX)
    ? t('sale.cancel.soldElsewhere', { saleNumber: reason.slice(SOLD_ELSEWHERE_PREFIX.length) })
    : reason
}

function CancelledNotice({ sale }: { sale: VehicleSale }) {
  const { t } = useTranslation('vehicleStock')
  if (sale.status !== 'CANCELLED' || !sale.cancel_reason) return null
  return (
    <Alert data-testid="vehicle-sale-cancelled">
      <AlertDescription className="break-words">
        {t('sale.cancel.notice', { date: formatDate(sale.cancelled_at), reason: cancelReason(t, sale.cancel_reason) })}
      </AlertDescription>
    </Alert>
  )
}

/** Open state of the cancel dialog; the header button and Strg+K open it. */
export function useCancelDialog() {
  const [open, setOpen] = useState(false)
  const openDialog = useCallback(() => setOpen(true), [])
  return { open, setOpen, openDialog }
}

/** The cancel dialog of a sale draft and, afterwards, why and when it was cancelled (AUT-4543). */
export function VehicleSaleCancellation(props: Props) {
  const { sale, open, onOpenChange } = props
  if (!sale) return null
  return (
    <>
      <CancelledNotice sale={sale} />
      <Dialog open={open} onOpenChange={onOpenChange}>
        {open && <CancelContent {...props} sale={sale} />}
      </Dialog>
    </>
  )
}
