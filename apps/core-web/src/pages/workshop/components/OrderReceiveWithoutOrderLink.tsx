import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { PackagePlus } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { canReceiveWithoutOrder } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Statuses of a job that still waits for parts (the API refuses the others). */
const PARTS_OPEN_STATUSES: ReadonlyArray<WorkshopOrder['status']> = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS']

/** AUT-4595: a part fetched with only a delivery note, received and reserved for this job. */
export function OrderReceiveWithoutOrderLink({ order }: { order: Pick<WorkshopOrder, 'id' | 'status'> }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  if (!canReceiveWithoutOrder(access) || !PARTS_OPEN_STATUSES.includes(order.status)) return null
  return (
    <Button asChild variant="outline" className="min-h-11">
      <Link
        to={`${APP_ROUTE_PATHS.purchaseOrderWithoutOrder}?workshopOrderId=${order.id}`}
        data-action-id={ENTITY_ACTION_IDS.purchaseOrderReceiveWithoutOrder}
      >
        <PackagePlus className="mr-2 h-4 w-4" /> {t('orderHeader.receiveWithoutOrder')}
      </Link>
    </Button>
  )
}
