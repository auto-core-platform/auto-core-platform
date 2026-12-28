import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { PickApprovalBadge } from './PickApprovalBadge'

/** "Kommissionieren" of a blocking part: with the KVA state, and without the link once the KVA was declined (AUT-3875). */
export function PartPickStep({ orderId, onNavigate }: { orderId: string; onNavigate?: () => void }) {
  const { t } = useTranslation('workshop')
  const { data: order } = useQuery(workshopOrderDetailQueryOptions(orderId))
  const approval = order?.pick_approval
  return (
    <>
      {approval ? <PickApprovalBadge approval={approval} /> : null}
      {approval === 'DECLINED' ? null : (
        <Button asChild variant='outline' className='min-h-11'>
          <Link to={APP_ROUTE_PATHS.workshopPickList} onClick={onNavigate}>
            {t('partBlockers.pick')}
          </Link>
        </Button>
      )}
    </>
  )
}
