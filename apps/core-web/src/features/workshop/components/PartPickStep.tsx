import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { PickApprovalBadge } from './PickApprovalBadge'
import { WorkshopOrderPickDrawer } from './WorkshopOrderPickDrawer'

/** Picks the parts of this order without leaving it. */
function PickHere({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const mayPick = canManageWorkshopTasks(useAccess())
  const [open, setOpen] = useState(false)
  if (!mayPick) return null
  return (
    <>
      <Button type='button' variant='outline' size='sm' className={SIDE_ACTION} data-action-exempt='ui-state' onClick={() => setOpen(true)}>
        {t('partBlockers.pick')}
      </Button>
      <WorkshopOrderPickDrawer open={open} orderId={orderId} onOpenChange={setOpen} successorCommandsOnPage />
    </>
  )
}

/**
 * "Kommissionieren" of a blocking part: with the KVA state, and without the step once the KVA was declined (AUT-3875).
 * On the line of the part it opens the picking of the order, which a finished order refuses; in a dialog it leads to the queue.
 */
export function PartPickStep({ orderId, onNavigate, inLine = false }: { orderId: string; onNavigate?: () => void; inLine?: boolean }) {
  const { t } = useTranslation('workshop')
  const { data: order } = useQuery(workshopOrderDetailQueryOptions(orderId))
  const approval = order?.pick_approval
  const pickHere = order?.status === 'COMPLETED' ? null : <PickHere orderId={orderId} />
  const link = (
    <Button asChild variant='outline' className='min-h-11'>
      <Link to={APP_ROUTE_PATHS.workshopPickList} onClick={onNavigate}>
        {t('partBlockers.pick')}
      </Link>
    </Button>
  )
  return (
    <>
      {approval ? <PickApprovalBadge approval={approval} /> : null}
      {approval === 'DECLINED' ? null : inLine ? pickHere : link}
    </>
  )
}
