import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import type { InventoryItem } from '@/api/types'
import { useInventory, useSalesOrderParts } from '@/api/inventory'
import { PartStatusBadge } from '@/components/inventory/PartStatusBadge'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatCurrency } from '@/lib/utils'
import { SalesOrderStockBadge } from './SalesOrderStockBadge'
import { FREE_LINE, LABOR_LINE, usePartSearchSelection } from './use-part-search-selection'

/** Default bin, else the bin with the most stock (only for hits that have stock). */
function pickLocation(item: { default_location?: string | null; warehouse_location?: string | null; quantity_available: number }) {
  return item.default_location ?? (item.quantity_available > 0 ? item.warehouse_location : null)
}

/** A stored order searches at its own site; a new order at the active site, where it is created. */
function usePartSearch(openOrderId: string | undefined, search: string, stored: boolean) {
  const atActiveSite = useInventory({ search, pageSize: 10 }, { enabled: !stored })
  const atOrderSite = useSalesOrderParts(openOrderId, search)
  return stored ? atOrderSite : atActiveSite
}

/** Popover that searches the parts inventory and hands the picked part back. */
export function SalesOrderItemSearch({
  orderId,
  onPick,
  onPickFree,
  onPickLabor,
}: {
  orderId?: string
  onPick: (item: InventoryItem) => void
  onPickFree: (description: string) => void
  /** AUT-4369: a labor line with the typed text as description. */
  onPickLabor: (description: string) => void
}) {
  const { t } = useTranslation('sales')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { data: inventory, isError } = usePartSearch(open ? orderId : undefined, query, Boolean(orderId))
  const pick = (item: InventoryItem) => {
    onPick(item)
    changeOpen(false)
  }
  const selection = usePartSearchSelection({ query, found: inventory?.data, failed: isError, onPick: pick })
  const changeOpen = (next: boolean) => {
    setOpen(next)
    if (!next) selection.reset()
  }
  const pickTyped = (add: (description: string) => void) => {
    add(query.trim())
    changeOpen(false)
    setQuery('')
  }
  const status = inventory ? 'noParts' : isError ? 'partSearchFailed' : 'searchingParts'

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline">
          <Plus className="mr-2 h-4 w-4" /> {t('orders.create.addLine')}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(400px,calc(100vw-1rem))] p-0" align="end">
        <Command shouldFilter={false} {...selection.commandProps}>
          <CommandInput
            placeholder={t('orders.create.searchPartsBySku')}
            value={query}
            onValueChange={(next) => {
              selection.reset()
              setQuery(next)
            }}
          />
          <CommandList>
            {selection.hits.length ? null : (
              <p role="status" className="py-4 text-center text-sm text-muted-foreground">
                {t(`orders.create.${status}`)}
              </p>
            )}
            <CommandGroup>
              {selection.hits.map((item) => (
                <CommandItem
                  key={item.id}
                  value={item.id}
                  className="min-h-11 cursor-pointer"
                  onSelect={() => pick(item)}
                >
                  <div className="flex flex-col">
                    <span className="font-medium">{item.sku}</span>
                    <span className="text-xs text-muted-foreground">{item.name}</span>
                    <span className="flex flex-wrap items-center gap-x-2">
                      <SalesOrderStockBadge available={item.quantity_available} />
                      <PartStatusBadge inactive={item.inactive} discontinued={item.discontinued} />
                      {pickLocation(item) ? (
                        <span className="text-xs text-muted-foreground">
                          {t('orders.create.stock.location', { location: pickLocation(item) })}
                        </span>
                      ) : null}
                    </span>
                  </div>
                  <div className="ml-auto font-medium">{formatCurrency(item.price)}</div>
                </CommandItem>
              ))}
            </CommandGroup>
            {selection.freeLineOffered ? (
              <CommandGroup>
                <CommandItem
                  value={FREE_LINE}
                  className="min-h-11 cursor-pointer"
                  onSelect={() => pickTyped(onPickFree)}
                >
                  <Plus className="mr-2 h-4 w-4" />
                  {query.trim()
                    ? t('orders.create.freeLineNamed', { text: query.trim() })
                    : t('orders.create.freeLine')}
                </CommandItem>
                <CommandItem
                  value={LABOR_LINE}
                  className="min-h-11 cursor-pointer"
                  onSelect={() => pickTyped(onPickLabor)}
                >
                  <Plus className="mr-2 h-4 w-4" />
                  {t('orders.create.laborLine')}
                </CommandItem>
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
