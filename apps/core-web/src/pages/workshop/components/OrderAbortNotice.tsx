import { useTranslation } from 'react-i18next'
import type { WorkshopOrder } from '@/api/types'
import { Alert } from '@/components/ui/alert'

const STOPPED_STATUSES = ['COMPLETED', 'INVOICED', 'CANCELLED']

/** AUT-3202: why the work was stopped. Hidden once new work reopened the order. */
export function OrderAbortNotice({ order }: { order: Pick<WorkshopOrder, 'status' | 'aborted_at' | 'abort_reason'> }) {
  const { t } = useTranslation('workshop')
  if (!order.aborted_at || !STOPPED_STATUSES.includes(order.status)) return null
  return (
    <Alert data-testid="order-abort-notice">
      <p className="font-medium">{t('statusMenu.abort.notice')}</p>
      <p className="break-words text-muted-foreground">{order.abort_reason}</p>
    </Alert>
  )
}
