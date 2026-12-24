import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useMechanicTaskDetail } from '@/api/mechanic'
import { getHttpErrorStatus } from '@/lib/error-utils'
import { useFocusFindingParam } from '@/features/mechanic-task-detail/hooks/useFocusFindingParam'
import { MechanicTaskDetailView } from '@/features/mechanic-task-detail/MechanicTaskDetailView'

export default function MechanicTaskDetailPage() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const { taskId = '' } = useParams<{ taskId: string }>()
  const { data: task, isLoading, error, refetch } = useMechanicTaskDetail(taskId)
  useFocusFindingParam(Boolean(task))

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <p className="text-sm text-muted-foreground">{t('mechanic.taskDetail.loading')}</p>
      </div>
    )
  }

  // A moved or cancelled task answers 404 on the live refetch: drop the stale task and its actions.
  if (!task || getHttpErrorStatus(error) === 404) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">{t('mechanic.taskDetail.notFound')}</p>
        <Button variant="outline" onClick={() => navigate('/mechanic/queue')}>
          {t('mechanic.taskDetail.backToQueue')}
        </Button>
      </div>
    )
  }

  return <MechanicTaskDetailView key={task.taskId} task={task} refetch={refetch} />
}
