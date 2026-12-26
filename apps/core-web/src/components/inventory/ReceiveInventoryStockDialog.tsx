import * as React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Link } from 'react-router-dom'
import { useAdjustmentValuation, useInventoryItem, useReceiveInventoryStock } from '@/api/inventory'
import { useLocations } from '@/api/locations'
import { BinPicker } from './BinPicker'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { parseQuantityText, QuantitySubmit, quantityInputProps, useQuantityReason } from './quantity-field'
import { BookedDeliveryNoteWarning } from './BookedDeliveryNoteWarning'
import { useBookedDeliveryNote } from '@/lib/booked-delivery-note'
import { useDialogKey } from '@/lib/use-dialog-key'
import { ReceiveRetailHint, useReceiveRetailAdjust } from './ReceiveRetailHint'
import { useReturnBooking } from './use-return-booking'
import { UnitCostDeviationHint } from './UnitCostDeviationHint'
import { unitCostDeviation } from './unit-cost-deviation'
import { InfoHint } from '@/components/ui/info-hint'
import { isDefaultBin, presetReceiveBin } from './default-bin'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatNumber } from '@/lib/format'
import { formatStockAdjustmentValueSource } from '@/lib/i18n/enum-labels'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { labelCopiesFor } from '@/features/labels/label-copies'
import type { PartLabelRequest } from '@/features/labels/PartLabelDialog'

type ReceiveInventoryStockDialogProps = {
  itemId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultQuantity?: string
  /** Books a customer return for this credit note instead of a free receipt. */
  creditNoteId?: string
  /** Offered in the success message: label the booked parts, preset with the booked bin and quantity. */
  onPrintLabel?: (request: PartLabelRequest) => void
}

// Mirrors the API limits of ReceiveInventoryStockDto.unitCost.
const MAX_UNIT_COST = 1_000_000

function parseUnitCost(raw: string): number | null | undefined {
  const trimmed = raw.trim().replace(',', '.')
  if (trimmed === '') return undefined
  const value = Number(trimmed)
  const decimals = trimmed.split('.')[1]?.length ?? 0
  return Number.isFinite(value) && value >= 0 && value <= MAX_UNIT_COST && decimals <= 4 ? value : null
}

function buildReceiveRequest(
  locationId: string,
  quantity: number,
  unitCost: number | undefined,
  reference: string,
  creditNoteId: string | undefined,
) {
  const origin = creditNoteId ? { creditNoteId } : reference ? { reference } : {}
  return {
    locationId,
    quantity,
    ...(unitCost === undefined ? {} : { unitCost }),
    ...origin,
  }
}

function ReceiveValueSummary({
  averageCost,
  valueSource,
  enteredCost,
  quantity,
}: {
  averageCost: number | null
  valueSource: string | undefined
  enteredCost: number | undefined
  /** Null while the typed quantity cannot be parsed. */
  quantity: number | null
}) {
  const { t } = useTranslation('inventory')
  const used = enteredCost ?? averageCost
  let sourceLabel = t('dialogs.receiveStock.valueNone')
  if (enteredCost !== undefined) sourceLabel = t('dialogs.receiveStock.valueEntered')
  else if (averageCost !== null) sourceLabel = formatStockAdjustmentValueSource(valueSource ?? 'AVG')
  return (
    <div className="space-y-1 rounded-md border border-border bg-muted/40 p-3 text-sm" data-testid="receive-value-summary">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground">
          {t('dialogs.receiveStock.usedValue')} (
          {sourceLabel}
          )
        </span>
        <span className="font-medium tabular-nums">{used !== null ? formatCurrency(used) : '–'}</span>
      </div>
      {used !== null && quantity !== null && quantity > 0 ? (
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground">{t('dialogs.receiveStock.valueTotal')}</span>
          <span className="font-semibold tabular-nums">{formatCurrency(used * quantity)}</span>
        </div>
      ) : null}
    </div>
  )
}

function ReceiveCostFields({
  unitCostText,
  onUnitCostChange,
  enteredCost,
  averageCost,
  creditNumber,
  onReferenceChange,
}: {
  onReferenceChange: (value: string) => void
  enteredCost: number | undefined
  unitCostText: string
  onUnitCostChange: (value: string) => void
  averageCost: number | null
  /** Set for a customer return: the reference is the credit note and cannot be edited. */
  creditNumber: string | undefined
}) {
  const { t } = useTranslation('inventory')
  const placeholder =
    averageCost === null
      ? undefined
      : formatNumber(averageCost, { minimumFractionDigits: 2, maximumFractionDigits: 4 })
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="receive-unit-cost">{t('dialogs.receiveStock.unitCost')}</Label>
        <Input
          id="receive-unit-cost"
          name="unitCost"
          value={unitCostText}
          onChange={(event) => onUnitCostChange(event.target.value)}
          placeholder={placeholder}
          inputMode="decimal"
          className="max-sm:min-h-11"
          aria-describedby={unitCostDeviation(enteredCost, averageCost) ? 'receive-unit-cost-hint' : undefined}
        />
        <UnitCostDeviationHint id="receive-unit-cost-hint" enteredCost={enteredCost} averageCost={averageCost} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="receive-reference">{t('dialogs.receiveStock.reference')}</Label>
        <Input
          key={creditNumber ?? 'free'}
          id="receive-reference"
          name="reference"
          defaultValue={creditNumber}
          onChange={(event) => onReferenceChange(event.target.value)}
          readOnly={creditNumber !== undefined}
          maxLength={100}
          placeholder={t('dialogs.receiveStock.referencePlaceholder')}
          className="max-sm:min-h-11"
        />
      </div>
    </>
  )
}

async function runAfterReceive(
  afterReceive: (() => Promise<void>) | undefined,
  messages: { applied: string; failed: string },
) {
  if (!afterReceive) return
  try {
    await afterReceive()
    toast.success(messages.applied)
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, messages.failed))
  }
}

/** The success message; where labels can be printed it offers them for the booked bin and quantity. */
function announceReceipt(
  message: string,
  labelText: string,
  onPrintLabel: ((request: PartLabelRequest) => void) | undefined,
  booked: { binId: string; quantity: number },
) {
  if (!onPrintLabel) {
    toast.success(message)
    return
  }
  toast.success(message, {
    action: { label: labelText, onClick: () => onPrintLabel({ binId: booked.binId, copies: labelCopiesFor(booked.quantity) }) },
    actionButtonStyle: { minHeight: 44 },
    duration: 10_000,
  })
}

/** A double click must not send the receipt twice: the button turns busy only after the next render. */
function useSingleSubmit(open: boolean, submit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>) {
  const busy = React.useRef(false)
  return (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!open || busy.current) return
    busy.current = true
    void submit(event).finally(() => {
      busy.current = false
    })
  }
}

function useReceiveSubmit({
  itemId,
  locationId,
  quantity,
  parsedUnitCost,
  onDone,
  onQuantityError,
  afterReceive,
  creditNoteId,
  onBookingSettled,
  idempotencyKey,
  duplicate,
  open,
  onPrintLabel,
}: {
  open: boolean
  onPrintLabel?: (request: PartLabelRequest) => void
  idempotencyKey: string
  duplicate: ReturnType<typeof useBookedDeliveryNote>
  itemId: string
  creditNoteId: string | undefined
  /** Runs after every booking attempt, booked or refused. */
  onBookingSettled: () => Promise<void>
  locationId: string
  /** Parsed quantity; null while the field is invalid (the button is disabled then). */
  quantity: number | null
  parsedUnitCost: number | null | undefined
  onDone: () => void
  onQuantityError: (message: string | null) => void
  /** Runs once the receipt is booked, e.g. the retail price adjustment. */
  afterReceive?: () => Promise<void>
}) {
  const { t } = useTranslation('inventory')
  const receiveMutation = useReceiveInventoryStock(itemId)

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    if (!locationId || quantity === null) {
      toast.error(t('dialogs.receiveStock.validationRequired'))
      return
    }
    if (parsedUnitCost === null) {
      toast.error(t('dialogs.receiveStock.invalidCost'))
      return
    }
    const reference = String(formData.get('reference') ?? '').trim()
    onQuantityError(null)
    try {
      await receiveMutation.mutateAsync({
        ...buildReceiveRequest(locationId, quantity, parsedUnitCost, reference, creditNoteId),
        ...duplicate.confirmation,
        idempotencyKey,
      })
      announceReceipt(t('dialogs.receiveStock.success'), t('labels.print'), onPrintLabel, { binId: locationId, quantity })
      await runAfterReceive(afterReceive, {
        applied: t('retailSuggestion.receiveApplied'),
        failed: t('retailSuggestion.receiveFailed'),
      })
      onDone()
    } catch (error: unknown) {
      if (duplicate.capture(error, reference)) return
      const message = getErrorMessage(error, t('dialogs.receiveStock.failed'))
      if (getErrorCode(error) === 'STOCK_QUANTITY_NOT_WHOLE') onQuantityError(message)
      else toast.error(message)
    } finally {
      if (creditNoteId) void onBookingSettled()
    }
  }

  const submitOnce = useSingleSubmit(open, submit)
  return { submitOnce, isPending: receiveMutation.isPending }
}

type DefaultLocations = Parameters<typeof isDefaultBin>[0]
type LocationList = React.ComponentProps<typeof BinPicker>['locations']

function ReceiveBinField({
  locationId,
  onChange,
  locations,
  defaultLocations,
}: {
  locationId: string
  onChange: (id: string) => void
  locations: LocationList
  defaultLocations: DefaultLocations
}) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid gap-2">
      <Label className={REQUIRED_LABEL_CLASS}>{t('dialogs.receiveStock.storageBin')}</Label>
      <BinPicker
        ariaLabel={t('dialogs.receiveStock.storageBin')}
        placeholder={t('dialogs.receiveStock.selectBin')}
        value={locationId}
        onChange={onChange}
        locations={locations}
      />
      {isDefaultBin(defaultLocations, locationId) ? (
        <p className="text-xs text-muted-foreground">{t('dialogs.receiveStock.defaultBin')}</p>
      ) : null}
    </div>
  )
}

function ReceiveQuantityField({
  value,
  onChange,
  reason,
  error,
}: {
  value: string
  onChange: (value: string) => void
  reason: string | null
  /** Refusal from the server, shown at the field. */
  error: string | null
}) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid gap-2">
      <Label htmlFor="receive-quantity" className={REQUIRED_LABEL_CLASS}>
        {t('dialogs.receiveStock.quantity')}
      </Label>
      <Input
        id="receive-quantity"
        name="quantity"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...quantityInputProps({ text: value, reason, reasonId: 'receive-submit-reason' })}
        {...(error ? { 'aria-invalid': true, 'aria-describedby': 'receive-quantity-error' } : {})}
      />
      {error ? (
        <p id="receive-quantity-error" role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function useReceiveFormState(itemId: string, open: boolean, defaultQuantity: string | undefined) {
  const { data: locationData } = useLocations({ enabled: open })
  const locations = locationData ?? []
  const { data: item } = useInventoryItem(open ? itemId : '')
  const [pickedId, setPickedId] = React.useState<string | null>(null)
  const locationId = pickedId ?? presetReceiveBin(item?.default_locations, locations)
  const [quantityText, setQuantityText] = React.useState(defaultQuantity ?? '')
  const [unitCostText, setUnitCostText] = React.useState('')
  /** Refusal of the server at the quantity field. */
  const [quantityError, setQuantityError] = React.useState<string | null>(null)
  const { data: valuation } = useAdjustmentValuation(itemId, locationId, open)
  const averageCost = valuation?.unitCost == null ? null : Number(valuation.unitCost)

  React.useEffect(() => {
    if (!open) {
      setPickedId(null)
      setUnitCostText('')
      setQuantityError(null)
    }
    setQuantityText(defaultQuantity ?? '')
  }, [open, defaultQuantity])

  return {
    locations,
    defaultLocations: item?.default_locations,
    unit: item?.unit,
    locationId,
    setPickedId,
    quantityText,
    setQuantityText,
    unitCostText,
    setUnitCostText,
    valuation,
    averageCost,
    parsedUnitCost: parseUnitCost(unitCostText),
    quantityError,
    setQuantityError,
  }
}

/** AUT-3133: one request key per opened dialog, and the delivery note number that needs a confirmation. */
function useRepeatGuard(open: boolean, label: string) {
  const { t } = useTranslation('common')
  const idempotencyKey = useDialogKey(open)
  const [referenceText, setReferenceText] = React.useState('')
  if (!open && referenceText) setReferenceText('')
  const duplicate = useBookedDeliveryNote(open, referenceText)
  const submitLabel = duplicate.booked ? t('bookedDeliveryNote.confirm') : label
  return { idempotencyKey, duplicate, setReferenceText, submitLabel }
}

const titleKey = (creditNoteId: string | undefined) =>
  creditNoteId ? 'dialogs.receiveStock.returnTitle' : 'dialogs.receiveStock.title'

export function ReceiveInventoryStockDialog({
  itemId,
  open,
  onOpenChange,
  defaultQuantity,
  creditNoteId,
  onPrintLabel,
}: ReceiveInventoryStockDialogProps) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const form = useReceiveFormState(itemId, open, defaultQuantity)
  const { locationId, parsedUnitCost, averageCost, valuation, quantityError, setQuantityError } = form
  const guard = useRepeatGuard(open, t('dialogs.receiveStock.submit'))
  const enteredCost = typeof parsedUnitCost === 'number' ? parsedUnitCost : undefined
  const retail = useReceiveRetailAdjust(itemId, open, enteredCost ?? null)

  const quantity = parseQuantityText(form.quantityText)
  const quantityReason = useQuantityReason()(form.quantityText, { unit: form.unit, rule: 'positive' })
  const customerReturn = useReturnBooking({ creditNoteId, itemId, open, quantity, quantityReason })
  const { submitReason } = customerReturn
  const handleSubmit = useReceiveSubmit({
    itemId,
    creditNoteId,
    onBookingSettled: customerReturn.refresh,
    locationId,
    quantity: submitReason ? null : quantity,
    parsedUnitCost,
    onDone: () => onOpenChange(false),
    onQuantityError: setQuantityError,
    afterReceive: retail.afterReceive,
    idempotencyKey: guard.idempotencyKey,
    duplicate: guard.duplicate,
    open,
    onPrintLabel,
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <form onSubmit={handleSubmit.submitOnce} noValidate>
          <DialogHeader>
            <DialogTitle>{t(titleKey(creditNoteId))}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <ReceiveBinField
              locationId={locationId}
              onChange={form.setPickedId}
              locations={form.locations}
              defaultLocations={form.defaultLocations}
            />
            <ReceiveQuantityField
              value={form.quantityText}
              onChange={(value) => {
                form.setQuantityText(value)
                setQuantityError(null)
              }}
              reason={customerReturn.inputReason}
              error={quantityError}
            />
            <ReceiveCostFields
              unitCostText={form.unitCostText}
              onUnitCostChange={form.setUnitCostText}
              enteredCost={enteredCost}
              averageCost={averageCost}
              creditNumber={customerReturn.creditNumber}
              onReferenceChange={guard.setReferenceText}
            />
            <BookedDeliveryNoteWarning booked={guard.duplicate.booked} />
            {retail.offer ? (
              <ReceiveRetailHint offer={retail.offer} checked={retail.adjust} onCheckedChange={retail.setAdjust} />
            ) : null}
            {locationId ? (
              <ReceiveValueSummary
                averageCost={averageCost}
                valueSource={valuation?.valueSource}
                enteredCost={enteredCost}
                quantity={quantity}
              />
            ) : null}
            <div className="flex items-center gap-1 text-sm">
              <Link to="/purchase-orders" className="font-medium underline underline-offset-2">
                {t('dialogs.receiveStock.purchaseOrderLink')}
              </Link>
              <InfoHint label={t('dialogs.receiveStock.purchaseOrderHintLabel')}>
                {t('dialogs.receiveStock.purchaseOrderHint')}
              </InfoHint>
            </div>
          </div>
          <DialogFooter>
            <QuantitySubmit
              id="receive-submit-reason"
              pending={handleSubmit.isPending}
              reason={submitReason}
              label={guard.submitLabel}
              className="max-sm:min-h-11"
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
