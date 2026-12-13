import { Boxes, ClipboardList, PackageSearch } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { useWorkshopPartRequests } from '@/api/workshop-part-requests'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export const PART_REQUESTS_SECTION_ID = 'part-requests-section'

/** Parts-staff header actions of the pick queue (AUT-2056): open requests, order shortages, manage containers. */
export function PickQueueHeaderActions() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  const canRequests = canManageWorkshopTasks(access)
  const { data: requests = [] } = useWorkshopPartRequests(canRequests)
  const canShortages = can(access, 'parts.requisition.purchase')
  const canContainers = can(access, 'stock.location.read')

  return (
    <div className='flex items-center gap-2 max-sm:w-full max-sm:flex-nowrap max-sm:[&_button]:flex-1 max-sm:[&_button]:px-2'>
      {canRequests && requests.length > 0 && (
        <Button
          variant='outline'
          aria-label={t('pick.queue.openRequestsAria', { count: requests.length })}
          onClick={() =>
            document.getElementById(PART_REQUESTS_SECTION_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        >
          <ClipboardList className='h-4 w-4 mr-2 max-sm:hidden' />
          {t('pick.queue.openRequests', { count: requests.length })}
        </Button>
      )}
      {canShortages && (
        <Button variant='outline' onClick={() => navigate(APP_ROUTE_PATHS.purchaseOrderShortages)}>
          <PackageSearch className='h-4 w-4 mr-2 max-sm:hidden' />
          {t('pick.queue.orderShortages')}
        </Button>
      )}
      {canContainers && (
        <Button variant='outline' onClick={() => navigate('/settings/locations')}>
          <Boxes className='h-4 w-4 mr-2 max-sm:hidden' />
          {t('pick.queue.manageContainers')}
        </Button>
      )}
    </div>
  )
}
