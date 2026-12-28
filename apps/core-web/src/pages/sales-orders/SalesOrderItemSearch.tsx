import { useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import type { InventoryItem } from '@/api/types'
import { useInventory, useSalesOrderParts } from '@/api/inventory'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { PartSearchHit } from './PartSearchHit'
import { usePartSearchOpening, type PartSearchHandle } from './use-part-search-opening'
import { FREE_LINE, LABOR_LINE, usePartSearchSelection } from './use-part-search-selection'

/** A stored order searches at its own site; a new order at the active site, where it is created. */
function usePartSearch(openOrderId: string | undefined, search: string, stored: boolean) {
  const atActiveSite = useInventory({ search, pageSize: 10, withSuccessors: 'true' }, { enabled: !stored })
  const atOrderSite = useSalesOrderParts(openOrderId, search)
  return stored ? atOrderSite : atActiveSite
}

/** Popover that searches the parts inventory and hands the picked part back. */
export function SalesOrderItemSearch({
  orderId,
  handleRef,
  onPick,
  onPickFree,
  onPickLabor,
}: {
  orderId?: string
  handleRef?: Ref<PartSearchHandle>
  /** Returns the line that holds the part now. */
  onPick: (item: InventoryItem) => number
  onPickFree: (description: string) => void
  /** AUT-4369: a labor line with the typed text as description. */
  onPickLabor: (description: string) => void
}) {
  const { t } = useTranslation('sales')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { data: inventory, isError } = usePartSearch(open ? orderId : undefined, query, Boolean(orderId))
  const pick = (item: InventoryItem) => {
    opening.picked(onPick(item))
    changeOpen(false)
    // The next search starts empty.
    setQuery('')
  }
  // Enter on a scanned number takes what its row takes: the successor of a superseded part (AUT-3369).
  const selection = usePartSearchSelection({
    query,
    found: inventory?.data,
    failed: isError,
    onPick: (hit) => pick(hit.successor_item ?? hit),
  })
  const changeOpen = (next: boolean) => {
    setOpen(next)
    if (!next) selection.reset()
  }
  const opening = usePartSearchOpening({
    handleRef,
    isOpen: open,
    openWith: (text, scanned) => {
      if (text !== undefined) {
        selection.reset()
        setQuery(text)
        if (scanned) selection.takeWhenFound(text)
      }
      setOpen(true)
    },
  })
  const pickTyped = (add: (description: string) => void) => {
    add(query.trim())
    changeOpen(false)
    setQuery('')
  }
  const status = inventory ? 'noParts' : isError ? 'partSearchFailed' : 'searchingParts'

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className="min-h-11 w-full justify-start px-2 pointer-fine:md:min-h-9 pointer-fine:md:h-9"
          data-action-exempt="ui-state"
          {...opening.triggerProps}
        >
          <Plus className="mr-2 h-4 w-4 shrink-0" /> {t('orders.create.addLine')}
          <span aria-hidden="true" className="ml-3 truncate font-normal text-muted-foreground max-sm:hidden">
            {t('orders.create.addLineHint')}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(400px,calc(100vw-1rem))] p-0" align="start" {...opening.contentProps}>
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
              {selection.hits.map((hit) => (
                <PartSearchHit key={hit.id} hit={hit} onPick={pick} />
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
