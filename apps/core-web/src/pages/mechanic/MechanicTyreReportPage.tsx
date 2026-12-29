import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TyreMeasurementSection } from '@/features/tyre-report/TyreMeasurementSection'
import { TyreReportSubject } from './TyreReportSubject'

export default function MechanicTyreReportPage() {
  const { t } = useTranslation('workshop')
  const { id } = useParams<{ id: string }>()
  const [search] = useSearchParams()
  const taskId = search.get('taskId')

  if (!id) return null

  return (
    <div className="space-y-4 p-4">
      {taskId ? (
        <Button asChild variant="ghost" className="min-h-11 gap-2">
          <Link to={`/mechanic/tasks/${encodeURIComponent(taskId)}`}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            {t('tyreReport.backToTask')}
          </Link>
        </Button>
      ) : null}
      <TyreReportSubject orderId={id} taskId={taskId} />
      <TyreMeasurementSection parent={{ kind: 'order', id }} orderId={id} />
    </div>
  )
}
