import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import type { InventoryItem } from '@/api/types'
import { useInventory } from '@/api/inventory'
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

/** Default bin, else the bin with the most stock (only for hits that have stock). */
function pickLocation(item: { default_location?: string | null; warehouse_location?: string | null; quantity_available: number }) {
  return item.default_location ?? (item.quantity_available > 0 ? item.warehouse_location : null)
}

/** Popover that searches the parts inventory and hands the picked part back. */
export function SalesOrderItemSearch({
  onPick,
  onPickFree,
}: {
  onPick: (item: InventoryItem) => void
  onPickFree: (description: string) => void
}) {
  const { t } = useTranslation('sales')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { data: inventory } = useInventory({ search: query, pageSize: 10 })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline">
          <Plus className="mr-2 h-4 w-4" /> {t('orders.create.addLine')}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(400px,calc(100vw-1rem))] p-0" align="end">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={t('orders.create.searchPartsBySku')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {inventory?.data.length ? null : (
              <p className="py-4 text-center text-sm text-muted-foreground">{t('orders.create.noParts')}</p>
            )}
            <CommandGroup>
              {inventory?.data.map((item) => (
                <CommandItem
                  key={item.id}
                  className="min-h-11"
                  onSelect={() => {
                    onPick(item)
                    setOpen(false)
                  }}
                >
                  <div className="flex flex-col">
                    <span className="font-medium">{item.sku}</span>
                    <span className="text-xs text-muted-foreground">{item.name}</span>
                    <span className="flex flex-wrap items-center gap-x-2">
                      <SalesOrderStockBadge available={item.quantity_available} />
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
            <CommandGroup>
              <CommandItem
                value="free-line"
                className="min-h-11"
                onSelect={() => {
                  onPickFree(query.trim())
                  setOpen(false)
                  setQuery('')
                }}
              >
                <Plus className="mr-2 h-4 w-4" />
                {query.trim()
                  ? t('orders.create.freeLineNamed', { text: query.trim() })
                  : t('orders.create.freeLine')}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
