import { useTranslation } from 'react-i18next'

import { useLocations } from '@/api/locations'
import { BinPicker } from '@/components/inventory/BinPicker'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export type InitialStockDraft = { locationId: string; quantity: string }
export type InitialStockErrors = { bin?: true; quantity?: true }

export const EMPTY_INITIAL_STOCK: InitialStockDraft = { locationId: '', quantity: '' }

/** Opening stock for a new item: a bin plus a quantity, both or neither. Missing parts are reported per field. */
export function parseInitialStock(
  draft: InitialStockDraft,
): { initial_stock: { locationId: string; quantity: number } } | { errors: InitialStockErrors } | null {
  const quantityText = draft.quantity.trim()
  if (!draft.locationId && !quantityText) return null
  const quantity = Number(quantityText)
  const errors: InitialStockErrors = {}
  if (!draft.locationId) errors.bin = true
  if (!quantityText || Number.isNaN(quantity) || quantity <= 0) errors.quantity = true
  if (errors.bin || errors.quantity) return { errors }
  return { initial_stock: { locationId: draft.locationId, quantity } }
}

/** Same bin picker and copy as "Einbuchen" (grouped by warehouse, `Code — Name`, searchable). */
export function InitialStockFields({
  draft,
  onChange,
  errors,
}: {
  draft: InitialStockDraft
  onChange: (draft: InitialStockDraft) => void
  errors: InitialStockErrors
}) {
  const { t } = useTranslation('inventory')
  const { data: locations } = useLocations()

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="grid min-w-0 content-start gap-2">
        <Label>{t('dialogs.receiveStock.storageBin')}</Label>
        <BinPicker
          ariaLabel={t('dialogs.receiveStock.storageBin')}
          placeholder={t('dialogs.receiveStock.selectBin')}
          value={draft.locationId}
          onChange={(locationId) => onChange({ ...draft, locationId })}
          locations={locations ?? []}
        />
        {errors.bin ? (
          <p role="alert" className="text-sm text-destructive">
            {t('addItemDialog.errors.required')}
          </p>
        ) : null}
      </div>
      <div className="grid min-w-0 content-start gap-2">
        <Label htmlFor="initial-stock-quantity">{t('dialogs.receiveStock.quantity')}</Label>
        <Input
          id="initial-stock-quantity"
          className="max-sm:min-h-11"
          type="number"
          min="0.001"
          step="0.001"
          value={draft.quantity}
          aria-invalid={errors.quantity ? true : undefined}
          onChange={(event) => onChange({ ...draft, quantity: event.target.value })}
        />
        {errors.quantity ? (
          <p role="alert" className="text-sm text-destructive">
            {t('addItemDialog.errors.required')}
          </p>
        ) : null}
      </div>
    </div>
  )
}
