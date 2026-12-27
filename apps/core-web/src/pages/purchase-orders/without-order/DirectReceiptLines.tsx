import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { useInventory } from '@/api/inventory'
import type { InventoryItem } from '@/api/types'
import { Button } from '@/components/ui/button'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { UnitPriceInput } from '@/components/ui/unit-price-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { lineQuantity, type DraftLine } from './direct-receipt-form'
import type { DirectReceiptForm } from './useDirectReceiptForm'

/** Search hits that are not on the receipt yet; none without a search term. */
function openHits(term: string, lines: DraftLine[], ...results: (InventoryItem[] | undefined)[]) {
  if (!term) return []
  return results.flatMap((parts) => parts ?? []).filter((part) => !lines.some((line) => line.catalogItemId === part.id))
}

/**
 * Parts of the vendor's brands, then those of other brands (confirmed when booking).
 * A vendor without brands is not restricted (AUT-4351).
 */
function usePartHits(term: string, vendorId: string, restricted: boolean, lines: DraftLine[]) {
  const own = useInventory(
    { search: term, vendorId: restricted ? vendorId : undefined, pageSize: 8 },
    { enabled: Boolean(vendorId) && term.length > 0 },
  )
  const other = useInventory({ search: term, notVendorId: vendorId, pageSize: 5 }, { enabled: restricted && term.length > 0 })
  const otherParts = restricted ? other.data?.data : undefined
  return { hits: openHits(term, lines, own.data?.data, otherParts), isFetching: own.isFetching }
}

function PartSearch({ vendorId, restricted, lines, onAdd }: { vendorId: string; restricted: boolean; lines: DraftLine[]; onAdd: (part: InventoryItem) => void }) {
  const { t } = useTranslation('finance')
  const [search, setSearch] = useState('')
  const term = search.trim()
  const { hits, isFetching } = usePartHits(term, vendorId, restricted, lines)

  return (
    <div className="space-y-2">
      <Label htmlFor="direct-part-search">{t('purchaseOrders.withoutOrder.addPart')}</Label>
      <Input
        id="direct-part-search"
        className="max-sm:min-h-11"
        value={search}
        disabled={!vendorId}
        placeholder={t('purchaseOrders.withoutOrder.partSearch')}
        onChange={(event) => setSearch(event.target.value)}
      />
      {term && !isFetching && hits.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('purchaseOrders.withoutOrder.noPart')}</p>
      ) : null}
      {hits.length > 0 && (
        <ul className="divide-y rounded-md border">
          {hits.map((part) => (
            <li key={part.id}>
              <button
                type="button"
                data-action-exempt="ui-state"
                className="min-h-11 w-full px-3 py-2 text-left hover:bg-muted"
                onClick={() => {
                  onAdd(part)
                  setSearch('')
                }}
              >
                <span className="font-medium">{part.name}</span>
                <span className="block text-xs text-muted-foreground">{[part.sku, part.brand].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function LineRow({ line, form }: { line: DraftLine; form: DirectReceiptForm }) {
  const { t } = useTranslation('finance')
  const qtyId = `direct-qty-${line.catalogItemId}`
  const priceId = `direct-price-${line.catalogItemId}`
  const error = line.qtyText ? lineQuantity(line).error : null
  const message = error ? t(`purchaseOrders.detail.${error}`) : null

  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 break-words">
          <p className="font-medium">{line.name}</p>
          <p className="text-xs text-muted-foreground">{line.sku}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-action-exempt="ui-state"
          className="min-h-11 min-w-11"
          aria-label={t('purchaseOrders.withoutOrder.removePart', { name: line.name })}
          onClick={() => form.removeLine(line.catalogItemId)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor={qtyId} className={REQUIRED_LABEL_CLASS}>
            {t('purchaseOrders.withoutOrder.quantity')}
          </Label>
          <Input
            id={qtyId}
            className="max-sm:min-h-11"
            inputMode="decimal"
            aria-required="true"
            value={line.qtyText}
            {...fieldInvalidProps(`${qtyId}-error`, message)}
            onChange={(event) => form.changeLine(line.catalogItemId, { qtyText: event.target.value })}
          />
          <FieldError id={`${qtyId}-error`} message={message} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={priceId}>{t('purchaseOrders.withoutOrder.price')}</Label>
          <UnitPriceInput
            id={priceId}
            className="max-sm:min-h-11"
            value={line.priceText}
            onValueChange={(priceText) => form.changeLine(line.catalogItemId, { priceText })}
          />
        </div>
      </div>
    </li>
  )
}

export function DirectReceiptLines({ form }: { form: DirectReceiptForm }) {
  return (
    <div className="space-y-3">
      {form.lines.length > 0 && (
        <ul className="space-y-2">
          {form.lines.map((line) => (
            <LineRow key={line.catalogItemId} line={line} form={form} />
          ))}
        </ul>
      )}
      <PartSearch
        vendorId={form.vendorId}
        restricted={form.vendorHasBrands}
        lines={form.lines}
        onAdd={(part) =>
          form.addLine({ catalogItemId: part.id, sku: part.sku, name: part.name, unit: part.unit, qtyText: '1', priceText: '' })
        }
      />
    </div>
  )
}
