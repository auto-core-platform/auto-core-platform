import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { useRecordStaffTasks, type StaffTaskLinkType } from '@/api/staff-tasks'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { SideCardContent, SideCardHeader } from '@/components/document/SideCardHeader'
import { Card } from '@/components/ui/card'
import { canCreateStaffTask } from '@/features/actions/action-role-predicates'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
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

function TaskEntries({ tasks, context }: Pick<ComponentProps<typeof StaffTaskList>, 'tasks' | 'context'>) {
  const { t } = useTranslation('tasks')
  if (tasks.length === 0) return <p className="text-sm text-muted-foreground">{t('empty')}</p>
  return <StaffTaskList tasks={tasks} context={context} />
}

function RecordTasksContent({ type, id, compact = false }: Props & { id: string }) {
  const { t } = useTranslation('tasks')
  const access = useAccess()
  const { data, isError, refetch } = useRecordStaffTasks({ type, id }, true)
  const { context, dialogs } = useTaskRowActions(data?.data ?? NO_TASKS)
  // Without tasks and without the right to add one, a side column would show only a title.
  if (compact && data?.data.length === 0 && !canCreateStaffTask(access)) return null
  return (
    <Card>
      <SideCardHeader title={t('title')} compact={compact}>
        <TaskCreateButtons compact={compact} />
      </SideCardHeader>
      <SideCardContent compact={compact} empty={data ? data.data.length === 0 : compact && !isError}>
        {data ? (
          <TaskEntries tasks={data.data} context={context} />
        ) : (
          <TaskQueryState isError={isError} onRetry={() => void refetch()} />
        )}
      </SideCardContent>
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
