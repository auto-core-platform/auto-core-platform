import { useEffect, useState, type ComponentProps, type FormEvent } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useLocations } from '@/api/locations'
import { BinPicker } from '@/components/inventory/BinPicker'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { formatLocationLabel } from '@/lib/location-label'
import { partBlockerLabel, partBlockerName, type PartBlockerLine } from '../part-blockers'
import { ReturnDemandChoice } from './ReturnDemandChoice'

const RETURN_REASON_ID = 'return-staged-part-reason'
const RETURN_SUMMARY_ID = 'return-staged-part-summary'

export type ReturnStagedPartDialogMode = 'return' | 'remove' | 'undo' | 'reduce'

/** Mode `reduce` (AUT-4827): the new quantity, what goes back, and why it cannot be booked (yet). */
interface ReduceIssued {
  quantity: number
  returned: number
  blockedReason: string | null
}

interface ReturnStagedPartDialogProps {
  open: boolean
  mode: ReturnStagedPartDialogMode
  line: PartBlockerLine | null
  isPending: boolean
  reduce?: ReduceIssued
  onCloseAutoFocus?: (event: Event) => void
  onClose: () => void
  onConfirm: (params: { returnLocationId: string; quantity?: number; stillNeeded?: boolean }) => void | Promise<void>
}

function resolveDisabledReason(
  isLocationValid: boolean,
  isQtyValid: boolean,
  maxQty: number,
  isDemandMissing: boolean,
  t: TFunction<'workshop'>,
): string | null {
  if (!isLocationValid) return t('partBlockers.returnDialog.locationRequired')
  if (!isQtyValid) return t('partBlockers.returnDialog.quantityInvalid', { max: maxQty })
  if (isDemandMissing) return t('partBlockers.returnDialog.demandRequired')
  return null
}

function confirmButtonLabel(
  mode: ReturnStagedPartDialogMode,
  isPending: boolean,
  t: TFunction<'workshop'>,
): string {
  if (isPending) return t('partBlockers.returnDialog.returning')
  return mode === 'remove'
    ? t('partBlockers.returnDialog.confirmRemove')
    : t('partBlockers.returnDialog.confirmReturn')
}

function resolveLocationLabel(
  locationId: string,
  locations: ReadonlyArray<{ id: string; code: string; name: string }>,
  line: PartBlockerLine | null,
): string | null {
  if (!locationId) return null
  const match = locations.find((loc) => loc.id === locationId)
  if (match) return formatLocationLabel(match.code, match.name)
  if (line?.returnLocationId !== locationId) return null
  return line.returnLocationLabel ?? null
}

function reduceDescription(
  { quantity }: ReduceIssued,
  line: PartBlockerLine | null,
  t: TFunction<'workshop'>,
  quantityWithUnit: ReturnType<typeof useQuantityWithUnit>,
): string {
  if (!line) return ''
  return t('partBlockers.returnDialog.reduceDescription', {
    part: partBlockerName(line),
    from: quantityWithUnit(line.consumedQty ?? 0, line.unit),
    to: quantityWithUnit(quantity, line.unit),
  })
}

function resolveDialogDescription(
  mode: ReturnStagedPartDialogMode,
  selectedLocationLabel: string | null,
  maxQty: number,
  line: PartBlockerLine | null,
  t: TFunction<'workshop'>,
  quantityWithUnit: ReturnType<typeof useQuantityWithUnit>,
  reduce: ReduceIssued | undefined,
): string {
  if (reduce) return reduceDescription(reduce, line, t, quantityWithUnit)
  if (mode === 'return') return line ? partBlockerLabel(line) : ''
  if (mode === 'undo') {
    if (!line) return ''
    const quantity = quantityWithUnit(line.consumedQty ?? 0, line.unit)
    return t('partBlockers.returnDialog.undoDescription', { part: partBlockerLabel(line), quantity })
  }
  if (selectedLocationLabel) {
    return t('partBlockers.returnDialog.removeDescriptionWithLocation', {
      qty: maxQty,
      location: selectedLocationLabel,
    })
  }
  return t('partBlockers.returnDialog.removeDescriptionGeneric', { qty: maxQty })
}

function isReturnQtyValid(mode: ReturnStagedPartDialogMode, qty: number, maxQty: number): boolean {
  if (mode !== 'return') return true
  return Number.isFinite(qty) && qty >= 0.001 && qty <= maxQty + 1e-6
}

function dialogTitle(
  mode: ReturnStagedPartDialogMode,
  t: TFunction<'workshop'>,
  quantityWithUnit: ReturnType<typeof useQuantityWithUnit>,
  line: PartBlockerLine | null,
  reduce: ReduceIssued | undefined,
): string {
  if (reduce) {
    return t('partBlockers.returnDialog.reduceTitle', { quantity: quantityWithUnit(reduce.returned, line?.unit) })
  }
  if (mode === 'undo') return t('partBlockers.undoIssue')
  return mode === 'remove'
    ? t('partBlockers.returnDialog.removeTitle')
    : t('partBlockers.returnDialog.returnTitle')
}

/** Bin and quantity of the form; each follows the line again when the refreshed order changes its value. */
function useReturnFields(open: boolean, line: PartBlockerLine | null) {
  const lineId = line?.id
  const maxQty = line ? (line.stagedQty ?? line.qty) : 0
  const originId = line?.returnLocationId ?? ''
  const [locationId, setLocationId] = useState('')
  const [qtyText, setQtyText] = useState('')
  // No preselection: the order line only changes on an explicit answer.
  const [stillNeeded, setStillNeeded] = useState<boolean | null>(null)

  useEffect(() => {
    if (open && lineId) setStillNeeded(null)
  }, [open, lineId])

  useEffect(() => {
    if (open && lineId) setLocationId(originId)
  }, [open, lineId, originId])

  useEffect(() => {
    if (open && lineId) setQtyText(String(maxQty))
  }, [open, lineId, maxQty])

  return { maxQty, locationId, setLocationId, qtyText, setQtyText, stillNeeded, setStillNeeded }
}

function RemoveOnOrderNote({ mode, qty = 0 }: { mode: ReturnStagedPartDialogMode; qty?: number }) {
  const { t } = useTranslation('workshop')
  if (mode !== 'remove' || qty <= 0) return null
  return <p>{t('partBlockers.returnDialog.removeOnOrder', { qty })}</p>
}

interface ReturnQuantityFieldProps {
  mode: ReturnStagedPartDialogMode
  value: string
  disabled: boolean
  onChange: (value: string) => void
}

function ReturnQuantityField({ mode, value, disabled, onChange }: ReturnQuantityFieldProps) {
  const { t } = useTranslation('workshop')
  if (mode !== 'return') return null
  return (
    <div className='space-y-1.5'>
      <Label htmlFor='return-staged-qty' className={REQUIRED_LABEL_CLASS}>
        {t('partBlockers.returnDialog.quantityLabel')}
      </Label>
      <Input
        id='return-staged-qty'
        type='text'
        inputMode='decimal'
        aria-required='true'
        className='min-h-11'
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
    </div>
  )
}

interface ReturnBinFieldProps {
  value: string
  locations: ComponentProps<typeof BinPicker>['locations']
  onChange: (locationId: string) => void
}

function ReturnBinField({ value, locations, onChange }: ReturnBinFieldProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-1.5'>
      <Label htmlFor='return-staged-bin' className={REQUIRED_LABEL_CLASS}>
        {t('partBlockers.returnDialog.locationLabel')}
      </Label>
      <BinPicker
        id='return-staged-bin'
        ariaLabel={t('partBlockers.returnDialog.locationLabel')}
        placeholder={t('partBlockers.returnDialog.locationPlaceholder')}
        value={value}
        onChange={onChange}
        locations={locations}
      />
    </div>
  )
}

/** Focus starts at the question: the Enter that ended the quantity must not press a button of the dialog. */
const REDUCE_SUMMARY_FOCUS = { 'data-dialog-autofocus': '', tabIndex: -1 }

export function ReturnStagedPartDialog({
  open,
  mode,
  line,
  isPending,
  reduce,
  onCloseAutoFocus,
  onClose,
  onConfirm,
}: ReturnStagedPartDialogProps) {
  const { t } = useTranslation('workshop')
  const quantityWithUnit = useQuantityWithUnit()
  const { data: locations = [] } = useLocations({ enabled: open })
  const { maxQty, locationId, setLocationId, qtyText, setQtyText, stillNeeded, setStillNeeded } = useReturnFields(
    open,
    line,
  )

  const parsedQty = Number(qtyText.replace(',', '.'))
  const isQtyValid = isReturnQtyValid(mode, parsedQty, maxQty)
  const isLocationValid = locationId.trim().length > 0

  const selectedLocationLabel = resolveLocationLabel(locationId, locations, line)
  const isDemandMissing = mode === 'return' && stillNeeded === null
  const blockedReason = reduce?.blockedReason ?? null
  const disabledReason = blockedReason ?? resolveDisabledReason(isLocationValid, isQtyValid, maxQty, isDemandMissing, t)
  const canSubmit = !isPending && disabledReason === null
  const description = resolveDialogDescription(mode, selectedLocationLabel, maxQty, line, t, quantityWithUnit, reduce)

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    void onConfirm({
      returnLocationId: locationId,
      ...(mode === 'return' ? { quantity: parsedQty, stillNeeded: stillNeeded === true } : {}),
    })
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && !isPending && onClose()}>
      <DialogContent
        className='w-[min(28rem,calc(100vw-2rem))]'
        aria-describedby={RETURN_SUMMARY_ID}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <form onSubmit={handleSubmit} className='space-y-4'>
          <DialogHeader>
            <DialogTitle>{dialogTitle(mode, t, quantityWithUnit, line, reduce)}</DialogTitle>
          </DialogHeader>
          {/* The part (return) or the confirmation question (remove) is dialog content, not a subtitle. */}
          <div
            id={RETURN_SUMMARY_ID}
            className='space-y-1 text-sm outline-none'
            {...(reduce ? REDUCE_SUMMARY_FOCUS : {})}
          >
            <p>{description}</p>
            <RemoveOnOrderNote mode={mode} qty={line?.onOrderQty} />
          </div>

          <ReturnQuantityField mode={mode} value={qtyText} disabled={isPending} onChange={setQtyText} />

          {mode === 'return' && line && (
            <ReturnDemandChoice
              line={line}
              returnQty={isQtyValid ? parsedQty : null}
              value={stillNeeded}
              disabled={isPending}
              onChange={setStillNeeded}
            />
          )}

          {/* Only once it can be used: a proposal that arrives later would replace the chosen bin. */}
          {blockedReason === null && <ReturnBinField value={locationId} locations={locations} onChange={setLocationId} />}

          <DialogFooter className='flex-col gap-2 sm:flex-row sm:items-start'>
            <Button type='button' variant='outline' className='min-h-11' disabled={isPending} onClick={onClose}>
              {t('orderDetail.cancel')}
            </Button>
            <div className='flex flex-col items-stretch sm:items-end'>
              <Button
                type='submit'
                variant={mode === 'remove' ? 'destructive' : 'default'}
                className='min-h-11'
                disabled={!canSubmit}
                aria-describedby={disabledReasonDescribedBy(RETURN_REASON_ID, disabledReason)}
              >
                {confirmButtonLabel(mode, isPending, t)}
              </Button>
              <DisabledReason id={RETURN_REASON_ID} reason={disabledReason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
