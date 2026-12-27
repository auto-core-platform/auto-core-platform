import type { TFunction } from 'i18next'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { VehicleSaleLine, VehicleSaleLineChange } from '@/api/vehicle-stock'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { VehicleSaleAccessoryPicker } from './VehicleSaleAccessoryPicker'
import { VehicleSaleLineTaxFields } from './VehicleSaleLineTaxFields'
import {
  allowsPassThrough,
  passThroughIncomplete,
  toLineChange,
  UNSTORED_CAR_TARGET,
  useLineTypeLabel,
  type LineFormValues,
} from './vehicle-sale-line-form'

const ADDABLE_TYPES = ['ACCESSORY', 'FITTING', 'TRANSFER', 'REGISTRATION_FEE', 'OTHER', 'DISCOUNT'] as const

function initialTaxValues(line: VehicleSaleLine | null) {
  return {
    // The NoVA position has its own dialog.
    taxRule: line?.tax_rule === 'PASS_THROUGH' ? ('PASS_THROUGH' as const) : ('STANDARD' as const),
    passThroughReference: line?.pass_through_reference ?? '',
    // Every change of money paid for the buyer is confirmed again.
    passThroughConfirmed: false,
  }
}

function initialValues(line: VehicleSaleLine | null, targets: readonly VehicleSaleLine[]): LineFormValues {
  return {
    type: line?.line_type ?? 'ACCESSORY',
    description: line?.description ?? '',
    quantity: line ? String(Number(line.quantity)).replace('.', ',') : '1',
    price: line ? String(line.unit_price_gross) : '',
    targetId: targets[0] ? (targets[0].id ?? UNSTORED_CAR_TARGET) : '',
    ...initialTaxValues(line),
  }
}

function TypeAndTarget({
  values,
  targets,
  onChange,
}: {
  values: LineFormValues
  targets: readonly VehicleSaleLine[]
  onChange: (next: Partial<LineFormValues>) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const typeLabel = useLineTypeLabel()
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="sale-line-type">{t('sale.lines.type')}</Label>
        <Select value={values.type} onValueChange={(type) => onChange({ type: type as LineFormValues['type'] })}>
          <SelectTrigger id="sale-line-type" className="max-sm:min-h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ADDABLE_TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {typeLabel(type)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {values.type === 'DISCOUNT' ? (
        <div className="grid gap-2">
          <Label htmlFor="sale-line-target">{t('sale.lines.target')}</Label>
          <Select value={values.targetId} onValueChange={(targetId) => onChange({ targetId })}>
            <SelectTrigger id="sale-line-target" className="max-sm:min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {targets.map((target) => (
                <SelectItem key={target.id} value={target.id ?? UNSTORED_CAR_TARGET}>
                  {target.line_type === 'VEHICLE' ? typeLabel('VEHICLE') : target.description}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </>
  )
}

/** Why saving is blocked, or null. */
function lineSaveReason(t: TFunction<'vehicleStock'>, values: LineFormValues, complete: boolean): string | null {
  if (complete) return null
  return passThroughIncomplete(values) ? t('sale.lines.passThroughIncomplete') : t('sale.lines.incomplete')
}

/** Adds a position, or changes the one given. */
export function VehicleSaleLineDialog({
  saleId,
  line,
  targets,
  pending,
  onSubmit,
  onClose,
}: {
  saleId: string
  line: VehicleSaleLine | null
  /** Positions a discount can take, the car first. */
  targets: readonly VehicleSaleLine[]
  pending: boolean
  onSubmit: (change: VehicleSaleLineChange) => void
  onClose: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const [values, setValues] = useState(() => initialValues(line, targets))
  const change = (next: Partial<LineFormValues>) => setValues((current) => ({ ...current, ...next }))
  const request = toLineChange(values, line)
  const reason = lineSaveReason(t, values, request !== null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (request) onSubmit(request)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{line ? t('sale.lines.editTitle') : t('sale.lines.addTitle')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          {line ? null : <TypeAndTarget values={values} targets={targets} onChange={change} />}
          {!line && values.type === 'ACCESSORY' ? (
            <VehicleSaleAccessoryPicker saleId={saleId} selectedId={values.catalogItemId} onPick={change} />
          ) : null}
          <div className="grid gap-2">
            <Label htmlFor="sale-line-description" className={REQUIRED_LABEL_CLASS}>
              {t('sale.lines.name')}
            </Label>
            <Input
              id="sale-line-description"
              className="max-sm:min-h-11"
              maxLength={200}
              aria-required
              value={values.description}
              onChange={(event) => change({ description: event.target.value })}
            />
          </div>
          {values.type === 'DISCOUNT' ? null : (
            <div className="grid gap-2">
              <Label htmlFor="sale-line-quantity">{t('sale.lines.quantity')}</Label>
              <Input
                id="sale-line-quantity"
                className="max-sm:min-h-11"
                inputMode="decimal"
                value={values.quantity}
                onChange={(event) => change({ quantity: event.target.value })}
              />
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="sale-line-price" className={REQUIRED_LABEL_CLASS}>
              {values.type === 'DISCOUNT' ? t('sale.lines.discountAmount') : t('sale.lines.price')}
            </Label>
            <NumberField
              id="sale-line-price"
              className="max-sm:min-h-11"
              kind="amount"
              aria-required
              value={values.price}
              onValueChange={(price) => change({ price })}
            />
            {allowsPassThrough(values.type) ? null : (
              <p className="text-xs text-muted-foreground">{t('sale.lines.vatRule')}</p>
            )}
          </div>
          {allowsPassThrough(values.type) ? <VehicleSaleLineTaxFields values={values} onChange={change} /> : null}
          <DialogFooter className="flex-col gap-1 sm:flex-col sm:items-end">
            <Button
              type="submit"
              data-action-exempt="ui-state"
              className="max-sm:min-h-11"
              disabled={!request || pending}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            >
              {t('sale.lines.save')}
            </Button>
            <DisabledReason id={reasonId} reason={reason} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
