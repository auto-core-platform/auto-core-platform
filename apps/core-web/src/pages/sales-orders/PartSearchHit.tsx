import { useTranslation } from 'react-i18next'
import type { InventoryItem } from '@/api/types'
import { PartStatusBadge } from '@/components/inventory/PartStatusBadge'
import { CommandItem } from '@/components/ui/command'
import { formatCurrency } from '@/lib/utils'
import { SalesOrderStockBadge } from './SalesOrderStockBadge'
import { oldPartSelectable, oldPartValue } from './part-search-successor'

/** Default bin, else the bin with the most stock (only for hits that have stock). */
function pickLocation(item: InventoryItem) {
  return item.default_location ?? (item.quantity_available > 0 ? item.warehouse_location : null)
}

/** Stock, part status and bin of the part a row adds. */
function HitFacts({ item, supersededBy }: { item: InventoryItem; supersededBy?: string }) {
  const { t } = useTranslation('sales')
  const location = pickLocation(item)
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      {supersededBy ? (
        <span className="text-xs font-medium">{t('orders.create.supersededBy', { sku: supersededBy })}</span>
      ) : null}
      <SalesOrderStockBadge available={item.quantity_available} />
      <PartStatusBadge inactive={item.inactive} discontinued={item.discontinued} />
      {location ? (
        <span className="text-xs text-muted-foreground">{t('orders.create.stock.location', { location })}</span>
      ) : null}
    </span>
  )
}

/**
 * One hit of the part search. A superseded part adds the last part of its chain and shows that part's stock,
 * bin and price; while the old part itself is in stock, a second row takes the old one (AUT-3369).
 */
export function PartSearchHit({ hit, onPick }: { hit: InventoryItem; onPick: (item: InventoryItem) => void }) {
  const { t } = useTranslation('sales')
  const successor = hit.successor_item
  const taken = successor ?? hit
  return (
    <>
      <CommandItem value={hit.id} className="min-h-11 cursor-pointer" onSelect={() => onPick(taken)}>
        <div className="flex flex-col">
          <span className="font-medium">{hit.sku}</span>
          <span className="text-xs text-muted-foreground">{hit.name}</span>
          <HitFacts item={taken} supersededBy={successor?.sku} />
        </div>
        <div className="ml-auto font-medium">{formatCurrency(taken.price)}</div>
      </CommandItem>
      {oldPartSelectable(hit) ? (
        <CommandItem value={oldPartValue(hit.id)} className="min-h-11 cursor-pointer pl-6" onSelect={() => onPick(hit)}>
          <div className="flex flex-col">
            <span className="text-sm">{t('orders.create.takeOldPart', { sku: hit.sku })}</span>
            <HitFacts item={hit} />
          </div>
          <div className="ml-auto font-medium">{formatCurrency(hit.price)}</div>
        </CommandItem>
      ) : null}
    </>
  )
}
