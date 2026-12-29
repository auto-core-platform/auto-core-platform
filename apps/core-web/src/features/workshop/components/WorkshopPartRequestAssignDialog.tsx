import { Fragment, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useInventory } from '@/api/inventory'
import type { InventoryItem, WorkshopPartRequest } from '@/api/types'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { partRequestLabel } from './part-request-label'
import { useAssignPartRequest } from './use-assign-part-request'
import { formatQuantity } from '@/lib/format/display'

/** The inventory search refuses longer terms. */
const MAX_SEARCH_LENGTH = 100

type AssignableRequest = Pick<WorkshopPartRequest, 'lineItemId' | 'itemNo' | 'description' | 'orderNumber'> &
  Partial<Pick<WorkshopPartRequest, 'vehicleName' | 'plate'>>

/** "3 im Regal, 0 frei" and the bin: reserved pieces are on the shelf but not free. */
function HitStock({ item }: { item: InventoryItem }) {
  const { t } = useTranslation('workshop')
  const free = item.quantity_available
  const location = item.default_location ?? item.warehouse_location
  return (
    <span
      data-stock-state={free > 0 ? 'in-stock' : 'out-of-stock'}
      className={free > 0 ? 'text-xs font-medium text-success' : 'text-xs font-medium text-destructive'}
    >
      {t('pick.requests.stockLine', { onHand: formatQuantity(item.quantity_on_hand ?? free), free: formatQuantity(free) })}
      {location && ` · ${t('pick.requests.location', { location })}`}
    </span>
  )
}

/** Order, vehicle and plate; a line break never splits one of them. */
function RequestContext({ request }: { request: AssignableRequest }) {
  const segments = [request.orderNumber, request.vehicleName, request.plate].filter(Boolean)
  return (
    <p data-testid='assign-context' className='text-sm font-medium'>
      {segments.map((segment, index) => (
        <Fragment key={index}>
          {index > 0 && ' · '}
          <span className='whitespace-nowrap'>{segment}</span>
        </Fragment>
      ))}
    </p>
  )
}

export function WorkshopPartRequestAssignDialog({
  request,
  open,
  onOpenChange,
}: {
  request: AssignableRequest
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(() => request.description.trim().slice(0, MAX_SEARCH_LENGTH))
  const searching = query.trim() !== ''
  const { pick, isPending } = useAssignPartRequest(request.lineItemId, () => onOpenChange(false))
  const { data: inventory, isFetching, isError } = useInventory({ search: query, pageSize: 10 }, { enabled: open && searching })
  // Without a term the list would show any ten articles, which have nothing to do with the request.
  const hits = searching ? (inventory?.data ?? []) : []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={(event) => {
          // Selected, so typing replaces the mechanic's text.
          event.preventDefault()
          inputRef.current?.focus()
          inputRef.current?.select()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('pick.requests.assign')}</DialogTitle>
          <DialogDescription>{partRequestLabel(request.itemNo, request.description)}</DialogDescription>
          <RequestContext request={request} />
        </DialogHeader>
        <Command shouldFilter={false}>
          <CommandInput
            ref={inputRef}
            maxLength={MAX_SEARCH_LENGTH}
            placeholder={t('pick.requests.searchPlaceholder')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {isError ? (
              <p role='alert' className='py-6 text-center text-sm text-destructive'>
                {t('pick.requests.searchFailed')}
              </p>
            ) : (
              !isFetching && <CommandEmpty>{t(searching ? 'pick.requests.noMatch' : 'pick.requests.typeToSearch')}</CommandEmpty>
            )}
            <CommandGroup>
              {hits.map((item) => (
                <CommandItem key={item.id} className='min-h-11' disabled={isPending} onSelect={() => pick(item.id)}>
                  <div className='flex flex-col'>
                    <span className='font-medium'>{item.sku}</span>
                    <span className='text-xs text-muted-foreground'>{item.name}</span>
                    <HitStock item={item} />
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
