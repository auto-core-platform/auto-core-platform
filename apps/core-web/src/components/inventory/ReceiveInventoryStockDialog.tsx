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
import { ReceiveRetailHint, useReceiveRetailAdjust } from './ReceiveRetailHint'
import { InfoHint } from '@/components/ui/info-hint'
import { isDefaultBin, presetReceiveBin } from './default-bin'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatNumber } from '@/lib/format'
import { formatStockAdjustmentValueSource } from '@/lib/i18n/enum-labels'
import { ensureNamespaceLoaded } from '@/lib/i18n'

type ReceiveInventoryStockDialogProps = {
  itemId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultQuantity?: string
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
) {
  return {
    locationId,
    quantity,
    ...(unitCost === undefined ? {} : { unitCost }),
    ...(reference ? { reference } : {}),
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
  quantity: number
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
      {used !== null && quantity > 0 ? (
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
  averageCost,
}: {
  unitCostText: string
  onUnitCostChange: (value: string) => void
  averageCost: number | null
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
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="receive-reference">{t('dialogs.receiveStock.reference')}</Label>
        <Input
          id="receive-reference"
          name="reference"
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

function useReceiveSubmit({
  itemId,
  locationId,
  quantity,
  parsedUnitCost,
  onDone,
  onQuantityError,
  afterReceive,
}: {
  itemId: string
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
      await receiveMutation.mutateAsync(buildReceiveRequest(locationId, quantity, parsedUnitCost, reference))
      toast.success(t('dialogs.receiveStock.success'))
      await runAfterReceive(afterReceive, {
        applied: t('retailSuggestion.receiveApplied'),
        failed: t('retailSuggestion.receiveFailed'),
      })
      onDone()
    } catch (error: unknown) {
      const message = getErrorMessage(error, t('dialogs.receiveStock.failed'))
      if (getErrorCode(error) === 'STOCK_QUANTITY_NOT_WHOLE') onQuantityError(message)
      else toast.error(message)
    }
  }

  return { submit, isPending: receiveMutation.isPending }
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

function useReceiveFormState(itemId: string, open: boolean, defaultQuantity: string | undefined) {
  const { data: locationData } = useLocations({ enabled: open })
  const locations = locationData ?? []
  const { data: item } = useInventoryItem(open ? itemId : '')
  const [pickedId, setPickedId] = React.useState<string | null>(null)
  const locationId = pickedId ?? presetReceiveBin(item?.default_locations, locations)
  const [quantityText, setQuantityText] = React.useState(defaultQuantity ?? '')
  const [unitCostText, setUnitCostText] = React.useState('')
  const { data: valuation } = useAdjustmentValuation(itemId, locationId, open)
  const averageCost = valuation?.unitCost == null ? null : Number(valuation.unitCost)

  React.useEffect(() => {
    if (!open) {
      setPickedId(null)
      setUnitCostText('')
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
  }
}

export function ReceiveInventoryStockDialog({
  itemId,
  open,
  onOpenChange,
  defaultQuantity,
}: ReceiveInventoryStockDialogProps) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const form = useReceiveFormState(itemId, open, defaultQuantity)
  const [quantityError, setQuantityError] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!open) setQuantityError(null)
  }, [open])
  const { locationId, parsedUnitCost, averageCost, valuation } = form
  const retail = useReceiveRetailAdjust(itemId, open, typeof parsedUnitCost === 'number' ? parsedUnitCost : null)

  const quantity = parseQuantityText(form.quantityText)
  const quantityReason = useQuantityReason()(form.quantityText, { unit: form.unit, rule: 'positive' })
  const handleSubmit = useReceiveSubmit({
    itemId,
    locationId,
    quantity: quantityReason ? null : quantity,
    parsedUnitCost,
    onDone: () => onOpenChange(false),
    onQuantityError: setQuantityError,
    afterReceive: retail.afterReceive,
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <form onSubmit={handleSubmit.submit} noValidate>
          <DialogHeader>
            <DialogTitle>{t('dialogs.receiveStock.title')}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <ReceiveBinField
              locationId={locationId}
              onChange={form.setPickedId}
              locations={form.locations}
              defaultLocations={form.defaultLocations}
            />
            <div className="grid gap-2">
              <Label htmlFor="receive-quantity" className={REQUIRED_LABEL_CLASS}>
                {t('dialogs.receiveStock.quantity')}
              </Label>
              <Input
                id="receive-quantity"
                name="quantity"
                value={form.quantityText}
                onChange={(event) => {
                  form.setQuantityText(event.target.value)
                  setQuantityError(null)
                }}
                {...quantityInputProps({ text: form.quantityText, reason: quantityReason, reasonId: 'receive-submit-reason' })}
                {...(quantityError ? { 'aria-invalid': true, 'aria-describedby': 'receive-quantity-error' } : {})}
              />
              {quantityError ? (
                <p id="receive-quantity-error" role="alert" className="text-xs text-destructive">
                  {quantityError}
                </p>
              ) : null}
            </div>
            <ReceiveCostFields
              unitCostText={form.unitCostText}
              onUnitCostChange={form.setUnitCostText}
              averageCost={averageCost}
            />
            {retail.offer ? (
              <ReceiveRetailHint offer={retail.offer} checked={retail.adjust} onCheckedChange={retail.setAdjust} />
            ) : null}
            {locationId ? (
              <ReceiveValueSummary
                averageCost={averageCost}
                valueSource={valuation?.valueSource}
                enteredCost={typeof parsedUnitCost === 'number' ? parsedUnitCost : undefined}
                quantity={quantity ?? 0}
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
              reason={quantityReason}
              label={t('dialogs.receiveStock.submit')}
              className="max-sm:min-h-11"
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
