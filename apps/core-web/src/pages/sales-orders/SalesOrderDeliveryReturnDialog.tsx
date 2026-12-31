import { useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { StorageLocation } from '@/api/locations'
import { salesOrderDetailQueryOptions, useDeliveryReturnBins, useReturnSalesDelivery } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { BinPicker } from '@/components/inventory/BinPicker'
import { parseQuantityText, quantityInputProps, useQuantityReason } from '@/components/inventory/quantity-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { getErrorCode } from '@/lib/error-utils'
import { DEFAULT_INVENTORY_UNIT } from '@/lib/inventory-unit'
import { isUnclearAnswer } from '@/lib/unclear-answer'
import { SelectField } from '@/pages/vendors/order-setup/SelectField'
import {
  formAfterReload,
  formOfLine,
  formOfRequest,
  openLinesOf,
  type DeliveryLine,
  type ReturnBody,
  type ReturnForm,
} from './sales-order-delivery-return'
import { deliveryPartText, useDeliveryQuantity } from './use-delivery-quantity'
import type { SalesOrderDeliveryReturnStep } from './useSalesOrderDeliveryReturn'

const REASON_MAX = 500

/** The order moved on and nothing can be returned any more: the reloaded page shows its new state. */
const CLOSING_CODES = ['SALES_DELIVERY_NOT_RETURNABLE', 'SALES_DELIVERY_FULLY_RETURNED']

type ReturnStep = Pick<SalesOrderDeliveryReturnStep, 'close' | 'unclear' | 'setUnclear'>

/** The order and values the dialog shows, and the request that books them. Without a clear answer the same request is sent again. */
function useReturnSubmit(opened: SalesOrder, { close, unclear, setUnclear }: ReturnStep) {
  const { t, i18n } = useTranslation('sales')
  const queryClient = useQueryClient()
  const returnGoods = useReturnSalesDelivery()
  const [order, setOrder] = useState(opened)
  const [form, setForm] = useState(() =>
    unclear ? formOfRequest(unclear.body, i18n.language) : formOfLine(openLinesOf(opened)[0], i18n.language),
  )
  const [changed, setChanged] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)

  /** Somebody else returned goods meanwhile: shows what is open now, and only a new click sends it. */
  const showAgain = async (error: unknown) => {
    const fresh = await queryClient.fetchQuery({ ...salesOrderDetailQueryOptions(order.id), staleTime: 0 })
    if (!fresh.delivery?.return_offered) {
      toast.error(translateSalesApiError(t, error))
      close()
      return
    }
    setOrder(fresh)
    setForm((current) => formAfterReload(fresh, current, i18n.language))
    setChanged(true)
  }

  const refused = async (error: unknown) => {
    const code = getErrorCode(error)
    if (code === 'SALES_DELIVERY_RETURN_EXCEEDED') return showAgain(error)
    if (code === 'IDEMPOTENCY_KEY_REUSED') {
      // The mutation loads the order again, so the card lists that return.
      toast.info(t('orders.detail.deliveryReturn.alreadyBooked'))
      close()
      return
    }
    toast.error(translateSalesApiError(t, error))
    if (code && CLOSING_CODES.includes(code)) close()
  }

  const send = async (body: ReturnBody) => {
    const request = unclear ?? { key: crypto.randomUUID(), body, order }
    try {
      await returnGoods.mutateAsync({ ...request.body, orderId: order.id, idempotencyKey: request.key })
    } catch (error: unknown) {
      const isUnclear = isUnclearAnswer(error, unclear !== null, 'SALES_DELIVERY_RETURN_CONCURRENT')
      setUnclear(isUnclear ? request : null)
      // The locked fields show what was sent, not what was typed.
      if (isUnclear) setForm(formOfRequest(request.body, i18n.language))
      await refused(error)
      return
    }
    setUnclear(null)
    toast.success(t('orders.detail.deliveryReturn.done'))
    close()
  }

  const submit = async (body: ReturnBody) => {
    if (submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setChanged(false)
    try {
      await send(body)
    } catch (error: unknown) {
      // The changed order could not be loaded: nothing here is known to be right any more.
      toast.error(translateSalesApiError(t, error, 'errors.loadFailed'))
      close()
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return { order, form, setForm, changed, submitting, submit }
}

/** First reason of the quantity; null when it can be sent. */
function useReturnQuantityReason() {
  const { t } = useTranslation('sales')
  const quantityOf = useDeliveryQuantity()
  const quantityReason = useQuantityReason()
  return (line: DeliveryLine, text: string): string | null => {
    const unit = line.books_stock ? (line.unit ?? DEFAULT_INVENTORY_UNIT) : undefined
    const reason = quantityReason(text, { unit, rule: 'positive' })
    if (reason) return reason
    if (Number(parseQuantityText(text)) <= Number(line.open_quantity)) return null
    return t('orders.detail.deliveryReturn.maxOpen', { max: quantityOf(line.open_quantity, line) })
  }
}

/** What is missing besides the quantity: the bin of goods that go back into stock, then the reason. */
function useMissingField() {
  const { t } = useTranslation('sales')
  return (line: DeliveryLine, form: ReturnForm, binsFailed: boolean): string | null => {
    if (line.books_stock && binsFailed) return t('orders.detail.deliveryReturn.binsFailed')
    if (line.books_stock && !form.locationId) return t('orders.detail.deliveryReturn.binRequired')
    return form.reason.trim() ? null : t('orders.detail.deliveryReturn.reasonRequired')
  }
}

const NOTHING_BLOCKED = { quantityReason: null, blockedReason: null }

/** Why the return cannot be sent yet: the first reason, and the one that belongs to the quantity. */
function useReturnReasons() {
  const quantityReasonOf = useReturnQuantityReason()
  const missingFieldOf = useMissingField()
  return (line: DeliveryLine, form: ReturnForm, binsFailed: boolean) => {
    const quantityReason = quantityReasonOf(line, form.quantity)
    return { quantityReason, blockedReason: quantityReason ?? missingFieldOf(line, form, binsFailed) }
  }
}

function bodyOf(line: DeliveryLine, form: ReturnForm): ReturnBody {
  return {
    delivery_line_id: line.id,
    quantity: Number(parseQuantityText(form.quantity)),
    reason: form.reason.trim(),
    ...(line.books_stock ? { location_id: form.locationId } : {}),
  }
}

/** The line to return from: a choice only when several are open. */
function LineField({
  id,
  lines,
  line,
  onChange,
}: {
  id: string
  lines: DeliveryLine[]
  line: DeliveryLine
  onChange: (line: DeliveryLine | undefined) => void
}) {
  const { t } = useTranslation('sales')
  const quantityOf = useDeliveryQuantity()
  const textOf = (entry: DeliveryLine) =>
    t('orders.detail.deliveryReturn.lineOption', { part: deliveryPartText(entry), open: quantityOf(entry.open_quantity, entry) })
  return (
    <>
      {lines.length > 1 ? (
        <SelectField
          id={id}
          label={t('orders.detail.deliveryReturn.line')}
          value={line.id}
          options={lines.map((entry) => ({ value: entry.id, label: textOf(entry) }))}
          onChange={(next) => onChange(lines.find((entry) => entry.id === next))}
        />
      ) : (
        <p className="break-words text-sm font-medium">{textOf(line)}</p>
      )}
      {Number(line.returned_quantity) > 0 && (
        <p className="text-sm">{t('orders.detail.deliveryReturn.alreadyReturned', { quantity: quantityOf(line.returned_quantity, line) })}</p>
      )}
    </>
  )
}

/** The order changed meanwhile, or the last request may be booked already. */
function ReturnNotices({ changed, unclear }: { changed: boolean; unclear: boolean }) {
  const { t } = useTranslation('sales')
  return (
    <>
      {changed && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {t('orders.detail.deliveryReturn.changed')}
        </p>
      )}
      {unclear && (
        <p role="status" className="text-sm font-medium">
          {t('orders.detail.deliveryReturn.unclear')}
        </p>
      )}
    </>
  )
}

/** Quantity, the bin of goods that go back into stock, and the reason. */
function ReturnFields({
  id,
  line,
  form,
  quantityReason,
  bins,
  onChange: change,
}: {
  id: string
  line: DeliveryLine
  form: ReturnForm
  quantityReason: string | null
  bins: StorageLocation[]
  onChange: (values: Partial<ReturnForm>) => void
}) {
  const { t } = useTranslation('sales')
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${id}-quantity`} className={REQUIRED_LABEL_CLASS}>
          {t('orders.detail.deliveryReturn.quantity')}
        </Label>
        <Input
          id={`${id}-quantity`}
          className="max-sm:min-h-11"
          value={form.quantity}
          onChange={(event) => change({ quantity: event.target.value })}
          {...quantityInputProps({ text: form.quantity, reason: quantityReason, reasonId: `${id}-reason-line` })}
        />
      </div>
      {line.books_stock && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-bin`} className={REQUIRED_LABEL_CLASS}>
            {t('orders.detail.deliveryReturn.bin')}
          </Label>
          <BinPicker
            id={`${id}-bin`}
            ariaLabel={t('orders.detail.deliveryReturn.bin')}
            placeholder={t('orders.detail.deliveryReturn.binPlaceholder')}
            value={form.locationId}
            onChange={(locationId) => change({ locationId })}
            locations={bins}
          />
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor={`${id}-why`} className={REQUIRED_LABEL_CLASS}>
          {t('orders.detail.deliveryReturn.reason')}
        </Label>
        <Textarea
          id={`${id}-why`}
          aria-required="true"
          maxLength={REASON_MAX}
          rows={3}
          className="max-sm:min-h-11"
          value={form.reason}
          onChange={(event) => change({ reason: event.target.value })}
        />
      </div>
    </>
  )
}

/** Mounted only while the dialog is open, so its values start new each time, or with those of the unclear request. */
function OpenedDialog({ opened, step }: { opened: SalesOrder; step: ReturnStep }) {
  const { t, i18n } = useTranslation('sales')
  const id = useId()
  const { order, form, setForm, changed, submitting, submit } = useReturnSubmit(opened, step)
  const lines = openLinesOf(order)
  const line = lines.find((entry) => entry.id === form.lineId) ?? lines[0]
  const bins = useDeliveryReturnBins(order.id, { enabled: line.books_stock })
  const reasonsOf = useReturnReasons()

  const isUnclear = step.unclear !== null
  // The reloaded order may already contain an unclear return, so nothing is checked here before it is sent again.
  const { quantityReason, blockedReason } = isUnclear ? NOTHING_BLOCKED : reasonsOf(line, form, bins.isError)
  const cancelsOrder = lines.length === 1 && parseQuantityText(form.quantity) === Number(line.open_quantity)
  const change = (values: Partial<ReturnForm>) => setForm((current) => ({ ...current, ...values }))

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !submitting) step.close() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="sales-order-delivery-return-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>{t('orders.detail.deliveryReturn.title', { number: order.delivery?.delivery_number })}</DialogTitle>
            <InfoHint label={t('orders.detail.deliveryReturn.hintLabel')}>{t('orders.detail.deliveryReturn.effect')}</InfoHint>
          </div>
        </DialogHeader>
        <ReturnNotices changed={changed} unclear={isUnclear} />
        <fieldset disabled={submitting || isUnclear} className="min-w-0 space-y-4">
          <LineField
            id={`${id}-line`}
            lines={lines}
            line={line}
            onChange={(next) => setForm((current) => formOfLine(next, i18n.language, current.reason))}
          />
          <ReturnFields id={id} line={line} form={form} quantityReason={quantityReason} bins={bins.data ?? []} onChange={change} />
        </fieldset>
        {cancelsOrder && <p className="text-sm">{t('orders.detail.deliveryReturn.cancelsOrder')}</p>}
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button type="button" variant="outline" className="max-sm:min-h-11" disabled={submitting} onClick={step.close}>
            {t('orders.detail.deliveryReturn.back')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <SubmitButtonPending
              pending={submitting}
              label={isUnclear ? t('orders.detail.deliveryReturn.resend') : t('orders.detail.deliveryReturn.submit')}
              className="max-sm:min-h-11"
              disabled={blockedReason !== null}
              describedBy={disabledReasonDescribedBy(`${id}-reason-line`, blockedReason)}
              onClick={() => void submit(bodyOf(line, form))}
            />
            <DisabledReason id={`${id}-reason-line`} reason={blockedReason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The dialog of "Rückgabe" (AUT-4534). It belongs to the page: a full return makes its button go. */
export function SalesOrderDeliveryReturnDialog({ deliveryReturn }: { deliveryReturn: ReturnStep & Pick<SalesOrderDeliveryReturnStep, 'opened'> }) {
  return deliveryReturn.opened ? <OpenedDialog opened={deliveryReturn.opened} step={deliveryReturn} /> : null
}
