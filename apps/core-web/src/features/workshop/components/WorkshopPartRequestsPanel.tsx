import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link2 } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { useWorkshopPartRequests } from '@/api/workshop-part-requests'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  createWorkshopPartRequestAssignAction,
  workshopPartRequestAssignActionId,
} from '@/features/actions/workshop-part-request-actions'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'
import { partRequestLabel } from './part-request-label'
import { PART_REQUESTS_SECTION_ID } from './PickQueueHeaderActions'

const AssignDialog = lazy(() =>
  import('./WorkshopPartRequestAssignDialog').then((m) => ({ default: m.WorkshopPartRequestAssignDialog })),
)

/** Open part requests of mechanics without a catalog article; parts staff link them so they can be picked (AUT-2048). */
export function WorkshopPartRequestsPanel() {
  const { t } = useTranslation(['workshop', 'common'])
  const access = useAccess()
  const allowed = canManageWorkshopTasks(access)
  const { data: requests = [], isError } = useWorkshopPartRequests(allowed)
  const [assignActionId, setAssignActionId] = useState<string | null>(null)
  const assignLabel = t('pick.requests.assign')

  // Cmd+K: one child per open request (publishes through the palette's shared page-section slot).
  useEffect(() => {
    const action = createWorkshopPartRequestAssignAction({
      label: assignLabel,
      entries: allowed
        ? requests.map((request) => ({
            lineItemId: request.lineItemId,
            label: `${partRequestLabel(request.itemNo, request.description)} (${request.orderNumber})`,
          }))
        : [],
    })
    const items = mapRegistryActionsToPalette([action], access, {}, { open: setAssignActionId }, () => '')
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('pick.requests.title'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [access, allowed, assignLabel, requests, t])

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
    <section id={PART_REQUESTS_SECTION_ID} className='scroll-mt-4 space-y-3 rounded-lg border p-4' aria-labelledby='part-requests-heading'>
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
                {partRequestLabel(request.itemNo, request.description)} × {request.qty}
              </p>
              <p className='text-sm text-muted-foreground'>
                {request.orderNumber} · {request.mechanicName ?? t('common:placeholders.unknown')} ·{' '}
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
