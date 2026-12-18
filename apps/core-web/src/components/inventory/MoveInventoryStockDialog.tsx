import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInventoryItem, useInventoryStockByLocation, useMoveInventoryStock } from '@/api/inventory'
import { useLocations, type StorageLocation } from '@/api/locations'
import { BinPicker } from './BinPicker'
import type { InventoryItem, InventoryStockByLocation } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { isDefaultBin, presetTargetBin } from './default-bin'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'

type MoveInventoryStockDialogProps = {
  item: Pick<InventoryItem, 'id' | 'sku' | 'name'> & Partial<Pick<InventoryItem, 'default_locations'>>
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
  /** Pre-selected source bin (opened from the per-bin stock list). */
  initialFromId?: string
}

/** The move form is valid with two different bins and a positive quantity. */
export function isMoveFormValid(fromId: string, toId: string, quantity: number): boolean {
  return Boolean(fromId) && Boolean(toId) && fromId !== toId && Number.isFinite(quantity) && quantity > 0
}

/** Free quantity of a bin: on hand minus reserved, never negative. */
export function freeQuantity(row: Pick<InventoryStockByLocation, 'quantity_on_hand' | 'quantity_reserved'>): number {
  return Math.max(0, row.quantity_on_hand - row.quantity_reserved)
}

function BinSelect({
  id,
  label,
  placeholder,
  value,
  onChange,
  locations,
  excludeId,
  hint,
  includeIds,
  detailById,
}: {
  id: string
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  locations: StorageLocation[]
  excludeId?: string
  hint?: string | null
  includeIds?: ReadonlySet<string>
  detailById?: Record<string, string>
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{label}</Label>
      <BinPicker
        id={id}
        ariaLabel={label}
        placeholder={placeholder}
        value={value}
        onChange={onChange}
        locations={locations}
        excludeId={excludeId}
        includeIds={includeIds}
        detailById={detailById}
      />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

function useMoveSources(itemId: string, open: boolean, initialFromId: string) {
  const { t } = useTranslation('inventory')
  const { data: stockRows } = useInventoryStockByLocation(open ? itemId : '')
  const sources = React.useMemo(() => (stockRows ?? []).filter((row) => row.quantity_on_hand > 0), [stockRows])
  const [pickedFromId, setFromId] = React.useState(initialFromId)
  const pickedStillValid = Boolean(pickedFromId) && (!stockRows || sources.some((row) => row.location_id === pickedFromId))
  const fromId = (pickedStillValid ? pickedFromId : '') || (sources.length === 1 ? sources[0].location_id : '')
  const fromRow = sources.find((row) => row.location_id === fromId)
  const sourceIds = React.useMemo(() => new Set(sources.map((row) => row.location_id)), [sources])
  const detailById = Object.fromEntries(
    sources.map((row) => [
      row.location_id,
      t(row.quantity_reserved > 0 ? 'moveStock.fromDetailReserved' : 'moveStock.fromDetail', {
        free: formatNumber(freeQuantity(row)),
        reserved: formatNumber(row.quantity_reserved),
      }),
    ]),
  )
  return { stockRows, sources, sourceIds, detailById, fromId, setFromId, freeAtSource: fromRow ? freeQuantity(fromRow) : null }
}

/** Reasons the move quantity cannot be posted: invalid for the unit, or above the free stock of the source bin. */
function useMoveQuantity(itemId: string, open: boolean, quantity: string, freeAtSource: number | null) {
  const { t } = useTranslation('inventory')
  const { data: detail } = useInventoryItem(open ? itemId : '')
  const quantityReason = useQuantityReason()(quantity, { unit: detail?.unit, rule: 'positive' })
  const parsedAmount = parseQuantityText(quantity)
  const exceedsFree = freeAtSource !== null && parsedAmount !== null && parsedAmount > freeAtSource
  const exceedsText = exceedsFree ? t('moveStock.exceedsFree', { free: formatNumber(freeAtSource) }) : null
  return { quantityReason, parsedAmount, exceedsFree, submitReason: quantityReason ?? exceedsText }
}

function MoveQuantityField({
  value,
  onChange,
  freeAtSource,
  exceedsFree,
  error,
  label,
  reason,
}: {
  value: string
  onChange: (value: string) => void
  freeAtSource: number | null
  exceedsFree: boolean
  error: string | null
  label: string
  reason: string | null
}) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid gap-2">
      <Label htmlFor="move-quantity" className={REQUIRED_LABEL_CLASS}>{label}</Label>
      <Input
        id="move-quantity"
        className="min-h-11 sm:min-h-9"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...quantityInputProps({ text: value, reason, reasonId: 'move-submit-reason' })}
        {...(exceedsFree || error ? { 'aria-invalid': true } : {})}
        {...(error ? { 'aria-describedby': 'move-quantity-error' } : exceedsFree ? { 'aria-describedby': 'move-quantity-hint' } : {})}
      />
      {error ? (
        <p id="move-quantity-error" role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {freeAtSource !== null ? (
        <div className="flex min-h-11 items-center justify-between gap-2 sm:min-h-0">
          <p id="move-quantity-hint" role="alert" className="text-xs text-destructive">
            {exceedsFree ? t('moveStock.exceedsFree', { free: formatNumber(freeAtSource) }) : null}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-8"
            disabled={freeAtSource <= 0}
            onClick={() => onChange(String(freeAtSource))}
          >
            {t('moveStock.all')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** "Umlagern": moves free stock of one article between two bins of the active site (permission `stock.move`). */
export function MoveInventoryStockDialog({ item, open, onOpenChange, onDone, initialFromId = '' }: MoveInventoryStockDialogProps) {
  const { t } = useTranslation('inventory')
  const moveMutation = useMoveInventoryStock(item.id)
  const { data: locations } = useLocations({ enabled: open })
  const { stockRows, sources, sourceIds, detailById, fromId, setFromId, freeAtSource } = useMoveSources(item.id, open, initialFromId)
  const [pickedToId, setPickedToId] = React.useState<string | null>(null)
  const presetToId = presetTargetBin(item.default_locations, fromId, locations ?? [])
  const toId = pickedToId ?? presetToId
  const [quantity, setQuantity] = React.useState('')
  const [setAsDefault, setSetAsDefault] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [quantityError, setQuantityError] = React.useState<string | null>(null)
  const changeQuantity = (value: string) => {
    setQuantity(value)
    setQuantityError(null)
    setError(null)
  }
  const changeFrom = (value: string) => {
    setFromId(value)
    setError(null)
  }
  const changeTo = (value: string) => {
    setPickedToId(value)
    setError(null)
  }
  const { quantityReason, parsedAmount, exceedsFree, submitReason } = useMoveQuantity(item.id, open, quantity, freeAtSource)
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amount = parsedAmount ?? Number.NaN
    if (quantityReason || !isMoveFormValid(fromId, toId, amount)) {
      setError(t('moveStock.validation'))
      return
    }
    if (exceedsFree) return
    setError(null)
    setQuantityError(null)
    try {
      await moveMutation.mutateAsync({ fromLocationId: fromId, toLocationId: toId, quantity: amount, setAsDefault })
      toast.success(t('moveStock.success'))
      onDone()
      onOpenChange(false)
    } catch (failure: unknown) {
      const message = getErrorMessage(failure, t('moveStock.failed'))
      if (getErrorCode(failure) === 'STOCK_QUANTITY_NOT_WHOLE') setQuantityError(message)
      else setError(message)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[425px]">
        <form onSubmit={handleSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>{t('moveStock.title')}</DialogTitle>
            <p className="break-words text-sm text-muted-foreground">
              {item.sku} · {item.name}
            </p>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <BinSelect
              id="move-from"
              label={t('moveStock.from')}
              placeholder={t('moveStock.selectBin')}
              value={fromId}
              onChange={changeFrom}
              locations={locations ?? []}
              includeIds={sourceIds}
              detailById={detailById}
            />
            {stockRows && sources.length === 0 ? (
              <p role="status" className="text-sm text-muted-foreground">
                {t('moveStock.noSource')}
              </p>
            ) : null}
            <BinSelect
              id="move-to"
              label={t('moveStock.to')}
              placeholder={t('moveStock.selectBin')}
              value={toId}
              onChange={changeTo}
              locations={locations ?? []}
              excludeId={fromId}
              hint={isDefaultBin(item.default_locations, toId) ? t('moveStock.defaultBin') : null}
            />
            <MoveQuantityField
              value={quantity}
              onChange={changeQuantity}
              freeAtSource={freeAtSource}
              exceedsFree={exceedsFree}
              error={quantityError}
              label={t('moveStock.quantity')}
              reason={quantityReason}
            />
            <label htmlFor="move-default" className="flex min-h-11 items-center gap-3 text-sm">
              <Checkbox
                id="move-default"
                checked={setAsDefault}
                onCheckedChange={(checked) => setSetAsDefault(checked === true)}
              />
              {t('moveStock.setDefault')}
            </label>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <QuantitySubmit
              id="move-submit-reason"
              pending={moveMutation.isPending}
              reason={submitReason}
              label={t('moveStock.submit')}
              className="min-h-11 sm:min-h-9"
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
