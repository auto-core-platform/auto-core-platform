import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInventory } from '@/api/inventory'
import { useAssignWorkshopPartRequest } from '@/api/workshop-part-requests'
import type { WorkshopPartRequest } from '@/api/types'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { partRequestLabel } from './part-request-label'
import { formatQuantity } from '@/lib/format/display'
import { getErrorMessage } from '@/lib/error-utils'

export function WorkshopPartRequestAssignDialog({
  request,
  open,
  onOpenChange,
}: {
  request: Pick<WorkshopPartRequest, 'lineItemId' | 'itemNo' | 'description'>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation(['workshop', 'common'])
  const [query, setQuery] = useState('')
  const assign = useAssignWorkshopPartRequest()
  const { data: inventory } = useInventory({ search: query, pageSize: 10 }, { enabled: open })

  const pick = (catalogItemId: string) => {
    assign.mutate(
      { lineItemId: request.lineItemId, catalogItemId },
      {
        onSuccess: () => {
          toast.success(t('pick.requests.assigned'))
          setQuery('')
          onOpenChange(false)
        },
        onError: (error) => toast.error(getErrorMessage(error, t('pick.requests.assignFailed'))),
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('pick.requests.assign')}</DialogTitle>
          <p className='text-sm text-muted-foreground'>
            {partRequestLabel(request.itemNo, request.description)}
          </p>
        </DialogHeader>
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={t('pick.requests.searchPlaceholder')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>{t('common:dataTable.noResults')}</CommandEmpty>
            <CommandGroup>
              {inventory?.data.map((item) => (
                <CommandItem
                  key={item.id}
                  className='min-h-11'
                  disabled={assign.isPending}
                  onSelect={() => pick(item.id)}
                >
                  <div className='flex flex-col'>
                    <span className='font-medium'>{item.sku}</span>
                    <span className='text-xs text-muted-foreground'>{item.name}</span>
                    <span
                      data-stock-state={item.quantity_available > 0 ? 'in-stock' : 'out-of-stock'}
                      className={
                        item.quantity_available > 0
                          ? 'text-xs font-medium text-success'
                          : 'text-xs font-medium text-destructive'
                      }
                    >
                      {item.quantity_available > 0
                        ? t('pick.requests.stockLine', { count: formatQuantity(item.quantity_available) })
                        : t('pick.requests.noStock')}
                      {(item.default_location ?? item.warehouse_location) &&
                        ` · ${t('pick.requests.location', { location: item.default_location ?? item.warehouse_location })}`}
                    </span>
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
