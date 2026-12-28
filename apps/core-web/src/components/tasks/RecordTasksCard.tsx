import { useTranslation } from 'react-i18next'
import { useRecordStaffTasks, type StaffTaskLinkType } from '@/api/staff-tasks'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { cn } from '@/lib/utils'
import { TaskCreateButtons } from './TaskCreateButtons'
import { StaffTaskList } from './StaffTaskList'
import { TaskQueryState } from './TaskQueryState'
import { useTaskRowActions } from './use-task-row-actions'

type Props = {
  type: StaffTaskLinkType
  id?: string
  /** In a narrow side column: without tasks only the line that adds one. */
  compact?: boolean
}

const NO_TASKS: never[] = []

function RecordTasksContent({ type, id, compact = false }: Props & { id: string }) {
  const { t } = useTranslation('tasks')
  const { data, isError, refetch } = useRecordStaffTasks({ type, id }, true)
  const { context, dialogs } = useTaskRowActions(data?.data ?? NO_TASKS)
  const headerOnly = compact && data?.data.length === 0
  return (
    <Card>
      <CardHeader className={cn('flex flex-row flex-wrap items-center justify-between gap-2 space-y-0', compact && 'flex-nowrap px-4 py-2')}>
        <CardTitle className={compact ? 'text-sm font-semibold' : 'text-base'}>{t('title')}</CardTitle>
        <TaskCreateButtons compact={compact} />
      </CardHeader>
      <CardContent className={cn(compact && 'px-4 pb-3', headerOnly && 'hidden')}>
        {data ? (
          data.data.length > 0 ? (
            <StaffTaskList tasks={data.data} context={context} />
          ) : (
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
          )
        ) : (
          <TaskQueryState isError={isError} onRetry={() => void refetch()} />
        )}
      </CardContent>
      {dialogs}
    </Card>
  )
}

/** Open tasks of one record with "Rückruf" and "Aufgabe"; nothing for members without the right. */
export function RecordTasksCard(props: Props) {
  const access = useAccess()
  if (!props.id || !can(access, 'task.read')) return null
  return (
    <LazyNamespaceContentGate namespaces={['tasks']}>
      <RecordTasksContent type={props.type} id={props.id} compact={props.compact} />
    </LazyNamespaceContentGate>
  )
}
