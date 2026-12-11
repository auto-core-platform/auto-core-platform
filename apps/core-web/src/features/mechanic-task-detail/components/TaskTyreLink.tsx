import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Gauge } from 'lucide-react'
import { Button } from '@/components/ui/button'

type TaskTyreLinkProps = {
  orderId: string
  taskId: string
}

export function TaskTyreLink({ orderId, taskId }: TaskTyreLinkProps) {
  const { t } = useTranslation('workshop')
  const to = `/workshop/orders/${encodeURIComponent(orderId)}?taskId=${encodeURIComponent(taskId)}`

  return (
    <Button asChild variant="outline" className="min-h-11 w-full gap-2 sm:w-auto">
      <Link to={to}>
        <Gauge className="h-4 w-4" aria-hidden="true" />
        {t('mechanic.taskDetail.measureTyres')}
      </Link>
    </Button>
  )
}
