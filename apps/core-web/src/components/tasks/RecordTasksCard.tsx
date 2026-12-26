import { useTranslation } from 'react-i18next'
import { useRecordStaffTasks, type StaffTaskLinkType } from '@/api/staff-tasks'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { TaskCreateButtons } from './TaskCreateButtons'
import { StaffTaskList } from './StaffTaskList'
import { TaskQueryState } from './TaskQueryState'
import { useTaskRowActions } from './use-task-row-actions'

type Props = { type: StaffTaskLinkType; id?: string }

const NO_TASKS: never[] = []

function RecordTasksContent({ type, id }: { type: StaffTaskLinkType; id: string }) {
  const { t } = useTranslation('tasks')
  const { data, isError, refetch } = useRecordStaffTasks({ type, id }, true)
  const { context, dialogs } = useTaskRowActions(data?.data ?? NO_TASKS)
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">{t('title')}</CardTitle>
        <TaskCreateButtons />
      </CardHeader>
      <CardContent>
        {data ? (
          data.data.length > 0 ? (
            <StaffTaskList tasks={data.data} context={context} />
          ) : (
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
          )
        ) : (
          <TaskQueryState isError={isError} onRetry={() => void refetch()} />
        )}
        {dialogs}
      </CardContent>
    </Card>
  )
}

/** Open tasks of one record with "Rückruf" and "Aufgabe"; nothing for members without the right. */
export function RecordTasksCard(props: Props) {
  const access = useAccess()
  if (!props.id || !can(access, 'task.read')) return null
  return (
    <LazyNamespaceContentGate namespaces={['tasks']}>
      <RecordTasksContent type={props.type} id={props.id} />
    </LazyNamespaceContentGate>
  )
}
