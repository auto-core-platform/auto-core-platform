import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useVehicleSaleAccessories, type VehicleSaleAccessory } from '@/api/vehicle-stock'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import type { LineFormValues } from './vehicle-sale-line-form'

function AccessoryResults({
  query,
  selectedId,
  onPick,
}: {
  query: ReturnType<typeof useVehicleSaleAccessories>
  selectedId: string | undefined
  onPick: (article: VehicleSaleAccessory) => void
}) {
  const { t } = useTranslation('vehicleStock')
  if (query.isError) {
    return <p className="text-sm text-destructive">{getErrorMessage(query.error, t('sale.lines.accessory.failed'))}</p>
  }
  if (!query.data) return null
  if (query.data.length === 0) return <p className="text-sm text-muted-foreground">{t('sale.lines.accessory.none')}</p>
  return (
    <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
      {query.data.map((article) => (
        <li key={article.catalog_item_id}>
          <Button
            type="button"
            variant="ghost"
            data-action-exempt="ui-state"
            aria-pressed={article.catalog_item_id === selectedId}
            className="h-auto min-h-11 w-full flex-col items-start whitespace-normal text-left aria-pressed:bg-muted"
            onClick={() => onPick(article)}
          >
            <span className="break-words">{article.name}</span>
            <span className="text-xs text-muted-foreground">
              {t('sale.lines.accessory.detail', {
                sku: article.sku,
                stock: formatNumber(Number(article.free_stock)),
                price: formatCurrency(article.unit_price_gross),
              })}
            </span>
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** Search in the parts store; picking an article fills the name and price, which stay editable. */
export function VehicleSaleAccessoryPicker({
  saleId,
  selectedId,
  onPick,
}: {
  saleId: string
  selectedId: string | undefined
  onPick: (values: Partial<LineFormValues>) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const [search, setSearch] = useState('')
  const term = useDebouncedValue(search.trim(), 250)
  const query = useVehicleSaleAccessories(saleId, term)
  return (
    <div className="grid gap-2">
      <Label htmlFor="sale-line-accessory">{t('sale.lines.accessory.search')}</Label>
      <Input
        id="sale-line-accessory"
        type="search"
        className="max-sm:min-h-11"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {term ? (
        <AccessoryResults
          query={query}
          selectedId={selectedId}
          onPick={(article) =>
            onPick({
              catalogItemId: article.catalog_item_id,
              description: article.name.slice(0, 200),
              price: article.unit_price_gross,
            })
          }
        />
      ) : null}
    </div>
  )
}
