import { useTranslation } from 'react-i18next'

import { useLocations } from '@/api/locations'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type InitialStockDraft = { locationId: string; quantity: string }

export const EMPTY_INITIAL_STOCK: InitialStockDraft = { locationId: '', quantity: '' }

/** Opening stock for a new item: a bin plus a quantity, both or neither. */
export function parseInitialStock(draft: InitialStockDraft): { locationId: string; quantity: number } | 'incomplete' | null {
  const quantityText = draft.quantity.trim()
  if (!draft.locationId && !quantityText) return null
  const quantity = Number(quantityText)
  if (!draft.locationId || !quantityText || Number.isNaN(quantity) || quantity <= 0) return 'incomplete'
  return { locationId: draft.locationId, quantity }
}

export function InitialStockFields({
  draft,
  onChange,
}: {
  draft: InitialStockDraft
  onChange: (draft: InitialStockDraft) => void
}) {
  const { t } = useTranslation('inventory')
  const { data: locations } = useLocations()
  const bins = (locations ?? []).filter((location) => location.type === 'bin')

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="grid min-w-0 gap-2">
        <Label>{t('addItemDialog.initialStock.bin')}</Label>
        <Select value={draft.locationId} onValueChange={(locationId) => onChange({ ...draft, locationId })}>
          <SelectTrigger className="max-sm:min-h-11" aria-label={t('addItemDialog.initialStock.bin')}>
            <SelectValue placeholder={t('addItemDialog.initialStock.selectBin')} />
          </SelectTrigger>
          <SelectContent>
            {bins.map((location) => (
              <SelectItem key={location.id} value={location.id}>
                {location.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid min-w-0 gap-2">
        <Label htmlFor="initial-stock-quantity">{t('addItemDialog.initialStock.quantity')}</Label>
        <Input
          id="initial-stock-quantity"
          className="max-sm:min-h-11"
          type="number"
          min="0.001"
          step="0.001"
          value={draft.quantity}
          onChange={(event) => onChange({ ...draft, quantity: event.target.value })}
        />
      </div>
    </div>
  )
}
