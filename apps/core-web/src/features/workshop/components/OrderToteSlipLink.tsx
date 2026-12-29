import { Printer } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { getPickDrawerLines } from '../pick-quantities'
import { toteSlipHref } from '../tote-slip'

/** The box still holds parts: it has a tote, the order did not end early and something is picked. */
function hasStagedBox(order: WorkshopOrder): boolean {
  if (!(order.stagingLocationId ?? order.staging_location_id)) return false
  if (order.status === 'CANCELLED' || order.aborted_at) return false
  return getPickDrawerLines(order).some((line) => line.pickedQuantity > 0)
}

/** AUT-4092: the tote slip stays printable from the order, not only from the pick confirmation. */
export function OrderToteSlipLink({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  if (!hasStagedBox(order)) return null
  return (
    <Button asChild variant='outline' className='min-h-11 self-start'>
      <Link to={toteSlipHref(order.id, null, '')}>
        <Printer className='mr-2 h-4 w-4' />
        {t('pick.drawer.printSlip')}
      </Link>
    </Button>
  )
}
