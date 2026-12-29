import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, Link2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useWorkshopPartRequests, type PartRequestFilter } from '@/api/workshop-part-requests'
import { useCancelWorkshopPartRequest } from '@/api/workshop-part-lines'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  createWorkshopPartRequestAssignAction,
  createWorkshopPartRequestCancelAction,
  createWorkshopPartRequestExcludeAction,
  workshopPartRequestAssignActionId,
} from '@/features/actions/workshop-part-request-actions'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import type { WorkshopPartRequest } from '@/api/types'
import { partRequestLabel } from './part-request-label'
import { PART_REQUESTS_SECTION_ID } from './PickQueueHeaderActions'
import { usePartPickExclusion } from '../use-part-pick-exclusion'

/** Order number, source, mechanic (only for their requests; omitted when unassigned, AUT-2567) and time. */
function requestMetaSegments(request: WorkshopPartRequest, sourceLabel: string | null): string[] {
  const mechanic = request.source === 'SERVICE_ADVISOR' ? undefined : request.mechanicName?.trim()
  return [request.orderNumber, ...(sourceLabel ? [sourceLabel] : []), ...(mechanic ? [mechanic] : []), formatDateTime(request.requestedAt)]
}

const AssignDialog = lazy(() =>
  import('./WorkshopPartRequestAssignDialog').then((m) => ({ default: m.WorkshopPartRequestAssignDialog })),
)

function PartRequestFilterToggle({ showCancelled, onChange }: { showCancelled: boolean; onChange: (filter: PartRequestFilter) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <ToggleGroup
      type='single'
      variant='outline'
      className='ml-auto'
      aria-label={t('pick.requests.filterLabel')}
      value={showCancelled ? 'cancelled' : 'open'}
      onValueChange={(value) => value && onChange(value as PartRequestFilter)}
    >
      {(['open', 'cancelled'] as const).map((value) => (
        <ToggleGroupItem key={value} value={value} className='min-h-11'>
          {t(`pick.requests.filter.${value}`)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/** Open parts without a catalog article (mechanic requests and advisor free text); parts staff link them so they can be picked (AUT-2048, AUT-4089). */
export function WorkshopPartRequestsPanel() {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const allowed = canManageWorkshopTasks(access)
  const [filter, setFilter] = useState<PartRequestFilter>('open')
  const { data: requests = [], isError } = useWorkshopPartRequests(allowed, 'open')
  const { data: cancelledRequests = [] } = useWorkshopPartRequests(allowed, 'cancelled')
  const [assignActionId, setAssignActionId] = useState<string | null>(null)
  const assignLabel = t('pick.requests.assign')
  const cancelLabel = t('partBlockers.cancel')
  const excludeLabel = t('pick.requests.exclude')
  const excludeById = usePartPickExclusion()
  const { mutateAsync: cancelMutate } = useCancelWorkshopPartRequest()
  const cancelById = useCallback(
    async (lineItemId: string) => {
      try {
        await cancelMutate({ lineItemId })
        toast.success(t('partBlockers.cancelled'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('partBlockers.cancelFailed')))
      }
    },
    [cancelMutate, t],
  )

  // Cmd+K: one child per open request (its own section key, the pick queue publishes next to it).
  useEffect(() => {
    const open = allowed ? requests : []
    const toEntry = (request: WorkshopPartRequest) => ({
      lineItemId: request.lineItemId,
      label: `${partRequestLabel(request.itemNo, request.description)} (${request.orderNumber})`,
    })
    const advisor = open.filter((request) => request.source === 'SERVICE_ADVISOR')
    const actions = [
      createWorkshopPartRequestAssignAction({ label: assignLabel, entries: open.map(toEntry) }),
      createWorkshopPartRequestCancelAction({ label: cancelLabel, entries: open.filter((request) => !advisor.includes(request)).map(toEntry) }),
      createWorkshopPartRequestExcludeAction({ label: excludeLabel, entries: advisor.map(toEntry) }),
    ]
    const items = mapRegistryActionsToPalette(actions, access, {}, { open: setAssignActionId, cancel: (id) => void cancelById(id), exclude: excludeById }, () => '')
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('pick.requests.title'), items } : null, 'part-requests')
    return () => publishSelectionPaletteSection(null, 'part-requests')
  }, [access, allowed, assignLabel, cancelById, cancelLabel, excludeById, excludeLabel, requests, t])

  if (!allowed) return null
  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('pick.requests.loadFailed')}
      </p>
    )
  }
  if (requests.length === 0 && cancelledRequests.length === 0) return null
  const showCancelled = filter === 'cancelled' || requests.length === 0
  const visible = showCancelled ? cancelledRequests : requests

  return (
    <section id={PART_REQUESTS_SECTION_ID} className='scroll-mt-4 space-y-3 rounded-lg border p-4' aria-labelledby='part-requests-heading'>
      <div className='flex items-center gap-2'>
        <h2 id='part-requests-heading' className='text-lg font-semibold'>
          {t('pick.requests.title')}
        </h2>
        <Badge variant='secondary'>{visible.length}</Badge>
        <PartRequestFilterToggle showCancelled={showCancelled} onChange={setFilter} />
      </div>
      <ul className='divide-y'>
        {visible.map((request) => (
          <li key={request.lineItemId} className='flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:gap-3'>
            <div className='min-w-0 flex-1'>
              <p className='font-medium'>
                {partRequestLabel(request.itemNo, request.description)} × {request.qty}
              </p>
              <p className='text-sm text-muted-foreground'>
                {requestMetaSegments(request, request.source ? t(`pick.requests.source.${request.source}`) : null).join(' · ')}
                {request.cancelledAt && ` · ${t('pick.requests.cancelledAt', { date: formatDateTime(request.cancelledAt) })}`}
              </p>
            </div>
            {request.status === 'CANCELLED' ? null : (
              <Button
                variant='outline'
                className='min-h-11'
                data-action-id={ENTITY_ACTION_IDS.workshopPartRequestAssign}
                onClick={() => setAssignActionId(workshopPartRequestAssignActionId(request.lineItemId))}
              >
                <Link2 className='mr-2 h-4 w-4' />
                {assignLabel}
              </Button>
            )}
            {request.source === 'SERVICE_ADVISOR' ? (
              <Button
                variant='ghost'
                className='min-h-11'
                data-action-id={ENTITY_ACTION_IDS.workshopPartRequestExclude}
                onClick={() => excludeById(request.lineItemId)}
              >
                <Ban className='mr-2 h-4 w-4' />
                {excludeLabel}
              </Button>
            ) : null}
            {assignActionId === workshopPartRequestAssignActionId(request.lineItemId) && (
              <Suspense fallback={null}>
                <AssignDialog
                  request={request}
                  open
                  onOpenChange={(next) => !next && setAssignActionId(null)}
                />
              </Suspense>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
