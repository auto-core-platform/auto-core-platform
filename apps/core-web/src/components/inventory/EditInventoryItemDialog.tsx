import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { InventoryItemDetail } from '@/api/inventory'
import { useRevenueGroups } from '@/api/useFinance'
import { EditItemConflictNotice } from './EditItemConflictNotice'
import { useEditItemForm } from './useEditItemForm'
import { useSaveItemEdit } from './useSaveItemEdit'
import { CorePartFields, readCoreCharge } from './CorePartFields'
import { RetailSuggestion } from '@/components/inventory/RetailSuggestion'
import { PriceMarginHint } from '@/components/inventory/PriceMarginHint'
import { stockAverageOf } from './stock-average'
import { BrandCombobox } from '@/components/BrandCombobox'
import { InventoryUnitSelect } from '@/components/inventory/InventoryUnitSelect'
import { RevenueGroupSelect } from '@/components/inventory/RevenueGroupSelect'
import { ItemNumbersFields } from './ItemNumbersFields'
import { StockLevelFields } from './StockLevelFields'
import { parseStockLevel } from './stock-level'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { parseEuroInput } from '@/lib/euro-input'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { FieldError } from '@/components/ui/field-error'
import { hasTooManyPriceDecimals, parseUnitPrice } from '@/lib/unit-price'

type EditInventoryItemDialogProps = {
  item: InventoryItemDetail
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Cost and retail price as typed; a price is valid at 0 or more, comma or dot. Null marks the invalid one. */
function checkPrices(costText: string, retailText: string): { cost: number | null; retail: number | null } {
  const valid = (text: string, parse = parseEuroInput) => {
    const value = parse(text)
    return value !== null && value >= 0 ? value : null
  }
  return { cost: valid(costText, parseUnitPrice), retail: valid(retailText) }
}

function PriceField({ id, name, label, value, invalid, error = null, onChange }: { id: string; name: string; label: string; value: string; invalid: boolean; error?: string | null; onChange: (next: string) => void }) {
  return (
    <>
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {label}
      </Label>
      <Input
        id={id}
        name={name}
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-required="true"
        {...(invalid ? { 'aria-invalid': true, 'aria-describedby': error ? `${id}-error` : 'edit-submit-reason' } : {})}
      />
      <FieldError id={`${id}-error`} message={error} />
    </>
  )
}

function RequiredTextField({ id, name, label, value, maxLength, invalid, onChange }: { id: string; name: string; label: string; value: string; maxLength: number; invalid: boolean | undefined; onChange: (next: string) => void }) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{label}</Label>
      <Input
        id={id}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-required="true"
        maxLength={maxLength}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
      />
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {t('addItemDialog.errors.required')}
        </p>
      )}
    </div>
  )
}

export function EditInventoryItemDialog({ item, open, onOpenChange }: EditInventoryItemDialogProps) {
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The form is not a direct child here, so the dialog lays out header, scrolling body and footer itself. */}
      <DialogContent className="flex flex-col overflow-hidden sm:max-w-[480px]">
        {/* Mounted with the dialog content, so every opening starts from the values shown then. */}
        <EditItemForm key={item.id} item={item} onSaved={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function EditItemForm({ item, onSaved }: { item: InventoryItemDetail; onSaved: () => void }) {
  const { t: tCommon } = useTranslation('common')
  const { t } = useTranslation('inventory')
  const form = useEditItemForm(item)
  const { base, values, conflict, set } = form
  const revenueGroups = useRevenueGroups({ enabled: true })

  const prices = checkPrices(values.cost, values.retail)
  const coreCharge = readCoreCharge(values.coreCharge)
  const priceReason = prices.cost === null || prices.retail === null || coreCharge === undefined ? t('dialogs.editItem.priceInvalid') : null
  const stockLevel = parseStockLevel(values, values.unit)
  const reason = priceReason ?? (stockLevel.valid ? null : t('stockLevel.fixReason'))
  const { errors, eanConflict, pending, handleSubmit } = useSaveItemEdit(item.id, form, prices, onSaved)

  return (
    <form onSubmit={handleSubmit} noValidate className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('dialogs.editItem.title')}</DialogTitle>
      </DialogHeader>
      <div className="dialog-body grid min-h-0 flex-1 content-start gap-4 overflow-y-auto overflow-x-hidden py-4 pr-1">
        {conflict ? <EditItemConflictNotice current={conflict.current} overwrites={conflict.overwrites} groups={revenueGroups.data} /> : null}
        <div className="grid grid-cols-2 gap-4">
          <RequiredTextField id="edit-sku" name="sku" label={t('dialogs.editItem.sku')} value={values.sku} maxLength={64} invalid={errors.sku} onChange={(next) => set('sku', next)} />
          <div className="grid gap-2">
            <Label>{t('dialogs.editItem.brand')}</Label>
            <BrandCombobox value={values.brandId} onChange={(next) => set('brandId', next)} />
          </div>
        </div>
        <RequiredTextField id="edit-name" name="name" label={t('dialogs.editItem.name')} value={values.name} maxLength={200} invalid={errors.name} onChange={(next) => set('name', next)} />
        <InventoryUnitSelect id="edit-unit" value={values.unit} onChange={(next) => set('unit', next)} locked={item.unit_locked === true} />
        <RevenueGroupSelect id="edit-revenue-group" value={values.revenueGroupId} onChange={(next) => set('revenueGroupId', next)} groups={revenueGroups} />
        <div className="grid grid-cols-2 gap-4">
          <div className="grid gap-2">
            <PriceField
              id="edit-cost"
              name="cost_price"
              label={t('dialogs.editItem.costPrice')}
              value={values.cost}
              invalid={prices.cost === null}
              error={hasTooManyPriceDecimals(values.cost) ? tCommon('inputErrors.unitPriceDecimals') : null}
              onChange={(next) => set('cost', next)}
            />
          </div>
          <div className="grid gap-2">
            <PriceField
              id="edit-retail"
              name="retail_price"
              label={t('dialogs.editItem.retailPrice')}
              value={values.retail}
              invalid={prices.retail === null}
              onChange={(next) => set('retail', next)}
            />
          </div>
        </div>
        <StockLevelFields idPrefix="edit" draft={values} errors={stockLevel.errors} onChange={(field, next) => set(field, next)} />
        <CorePartFields values={values} onChange={(field, next) => set(field, next)} />
        <PriceMarginHint costText={values.cost} retailText={values.retail} averageCost={stockAverageOf(item.cost_summary)} />
        <RetailSuggestion
          costText={values.cost === base.cost ? '' : values.cost}
          brandId={values.brandId}
          revenueGroupId={values.revenueGroupId}
          currentRetail={parseEuroInput(values.retail)}
          onApply={(price) => set('retail', String(price))}
        />
        <ItemNumbersFields idPrefix="edit" value={values} onChange={form.patch} eanConflict={eanConflict} onOpenConflict={onSaved} itemId={item.id} />
      </div>
      <DialogFooter>
        <div className="flex flex-col gap-1 sm:items-end">
          <SubmitButtonPending
            type="submit"
            pending={pending}
            disabled={Boolean(reason)}
            describedBy={disabledReasonDescribedBy('edit-submit-reason', reason)}
            label={t('actions.saveChanges')}
            className="max-sm:min-h-11"
          />
          <DisabledReason id="edit-submit-reason" reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}
