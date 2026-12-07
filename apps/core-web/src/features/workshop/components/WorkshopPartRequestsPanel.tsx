import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Link2 } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { useInventory } from '@/api/inventory'
import { useAssignWorkshopPartRequest, useWorkshopPartRequests } from '@/api/workshop'
import type { WorkshopPartRequest } from '@/api/types'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import {
  usePublishWorkshopPartRequests,
  workshopPartRequestAssignActionId,
} from '@/features/actions/workshop-part-request-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

function AssignDialog({
  request,
  open,
  onOpenChange,
}: {
  request: WorkshopPartRequest
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('workshop')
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
          <DialogTitle>{t('pick.requests.assignTitle')}</DialogTitle>
          <p className='text-sm text-muted-foreground'>
            {request.itemNo} · {request.description}
          </p>
        </DialogHeader>
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={t('pick.requests.searchPlaceholder')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>{t('pick.requests.noArticles')}</CommandEmpty>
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

/** Open part requests of mechanics without a catalog article; parts staff link them so they can be picked (AUT-2048). */
export function WorkshopPartRequestsPanel() {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const allowed = canManageWorkshopTasks(access)
  const { data: requests = [], isError } = useWorkshopPartRequests(allowed)
  const [assignActionId, setAssignActionId] = useState<string | null>(null)
  const assignLabel = t('pick.requests.assign')

  const paletteState = useMemo(
    () => ({
      label: assignLabel,
      entries: allowed
        ? requests.map((request) => ({
            lineItemId: request.lineItemId,
            label: `${request.itemNo} · ${request.description} (${request.orderNumber})`,
          }))
        : [],
    }),
    [allowed, assignLabel, requests],
  )
  usePublishWorkshopPartRequests(paletteState)

  const dispatchAction = useCallback(
    (actionId: string) => {
      if (!actionId.startsWith(ENTITY_ACTION_IDS.workshopPartRequestAssign)) return false
      if (!allowed) return true
      if (requests.length === 0) return false
      setAssignActionId(actionId)
      return true
    },
    [allowed, requests.length],
  )
  useActionParamDispatch(dispatchAction)

  if (!allowed) return null
  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('pick.requests.loadFailed')}
      </p>
    )
  }
  if (requests.length === 0) return null

  return (
    <section className='space-y-3 rounded-lg border p-4' aria-labelledby='part-requests-heading'>
      <div className='flex items-center gap-2'>
        <h2 id='part-requests-heading' className='text-lg font-semibold'>
          {t('pick.requests.title')}
        </h2>
        <Badge variant='secondary'>{requests.length}</Badge>
      </div>
      <ul className='divide-y'>
        {requests.map((request) => (
          <li key={request.lineItemId} className='flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:gap-3'>
            <div className='min-w-0 flex-1'>
              <p className='font-medium'>
                {request.itemNo} · {request.description} × {request.qty}
              </p>
              <p className='text-sm text-muted-foreground'>
                {request.orderNumber} · {request.mechanicName ?? t('pick.requests.unknownMechanic')} ·{' '}
                {formatDateTime(request.requestedAt)}
              </p>
            </div>
            <Button
              variant='outline'
              className='min-h-11'
              data-action-id={ENTITY_ACTION_IDS.workshopPartRequestAssign}
              onClick={() => setAssignActionId(workshopPartRequestAssignActionId(request.lineItemId))}
            >
              <Link2 className='mr-2 h-4 w-4' />
              {assignLabel}
            </Button>
            <AssignDialog
              request={request}
              open={assignActionId === workshopPartRequestAssignActionId(request.lineItemId)}
              onOpenChange={(next) => setAssignActionId(next ? workshopPartRequestAssignActionId(request.lineItemId) : null)}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}
