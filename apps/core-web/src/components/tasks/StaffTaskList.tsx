import { useMemo, useState } from 'react'
import { Phone } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useStaffTaskResult, useTakeStaffTask, type StaffTask } from '@/api/staff-tasks'
import { useAccess } from '@/access/use-access'
import { Badge } from '@/components/ui/badge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createStaffTaskRowActions, type StaffTaskRowContext } from '@/features/actions/staff-task-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateUtcMedium } from '@/lib/format'
import { staffTaskLinkHref } from './task-links'
import { TaskNotReachedDialog, TaskReassignDialog } from './TaskRowDialogs'

export function formatTaskDue(day: string, time: string | null): string {
  const date = formatDateUtcMedium(`${day}T00:00:00Z`)
  return time ? `${date}, ${time}` : date
}

type OpenDialog = { type: 'notReached' | 'reassign'; task: StaffTask } | null

function useTaskRowContext(open: (dialog: OpenDialog) => void): StaffTaskRowContext {
  const { t } = useTranslation('tasks')
  const take = useTakeStaffTask()
  const result = useStaffTaskResult()
  const run = async (write: () => Promise<unknown>, success: string) => {
    try {
      await write()
      toast.success(success)
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.failed')))
    }
  }
  return {
    onTake: (task) => run(() => take.mutateAsync(task.id), t('toasts.taken')),
    onReached: (task) => run(() => result.mutateAsync({ id: task.id, result: 'REACHED' }), t('toasts.done')),
    onDone: (task) => run(() => result.mutateAsync({ id: task.id, result: 'DONE' }), t('toasts.done')),
    onNotReached: (task) => open({ type: 'notReached', task }),
    onReassign: (task) => open({ type: 'reassign', task }),
  }
}

function TaskBadges({ task }: { task: StaffTask }) {
  const { t } = useTranslation('tasks')
  return (
    <>
      {task.is_new ? <Badge>{t('new')}</Badge> : null}
      {task.priority === 'URGENT' ? <Badge variant="destructive">{t('urgent')}</Badge> : null}
      {task.kind === 'CALLBACK' ? <Badge variant="outline">{t('kind.CALLBACK')}</Badge> : null}
      {task.away_reason ? <Badge variant="secondary">{t(`away.${task.away_reason}`)}</Badge> : null}
    </>
  )
}

function TaskAssigneeLabel({ task }: { task: StaffTask }) {
  const { t } = useTranslation('tasks')
  if (task.assignee_member_id) return <span>{task.assignee_name ?? t('assignee.unknown')}</span>
  return task.assignee_role ? (
    <span>{t('assignee.role', { role: t(`roles.${task.assignee_role as 'ADMIN'}`) })}</span>
  ) : null
}

function TaskLinks({ task }: { task: StaffTask }) {
  const { t } = useTranslation('tasks')
  if (task.links.length === 0 && task.hidden_links === 0 && task.kind !== 'CALLBACK') return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {task.phone ? (
        <a href={`tel:${task.phone}`} className="inline-flex min-h-11 items-center gap-1 font-medium underline">
          <Phone className="h-4 w-4" aria-hidden="true" />
          {task.phone}
        </a>
      ) : null}
      {task.kind === 'CALLBACK' && !task.phone ? <span className="text-muted-foreground">{t('noPhone')}</span> : null}
      {task.links.map((link) => (
        <Link key={link.type} to={staffTaskLinkHref(link.type, link.id)} className="inline-flex min-h-11 items-center underline">
          {t(`links.${link.type}`)} {link.label}
        </Link>
      ))}
      {task.hidden_links > 0 ? <span className="text-muted-foreground">{t('hiddenLink')}</span> : null}
    </div>
  )
}

/** Task rows with their one-tap actions; used on the dashboard and on the pages of linked records. */
export function StaffTaskList({ tasks }: { tasks: StaffTask[] }) {
  const { t } = useTranslation('tasks')
  const access = useAccess()
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const context = useTaskRowContext(setDialog)
  const actions = useMemo(() => Object.values(createStaffTaskRowActions(t)), [t])
  return (
    <>
      <ul className="divide-y divide-border">
        {tasks.map((task) => (
          <li key={task.id} className="space-y-1 py-3" data-testid="staff-task-row">
            <div className="flex flex-wrap items-center gap-2">
              <TaskBadges task={task} />
              <span className="min-w-0 break-words font-medium">{task.text}</span>
            </div>
            <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
              <span className={task.bucket === 'OVERDUE' ? 'text-destructive' : undefined}>
                {formatTaskDue(task.due_on, task.due_time)}
              </span>
              <TaskAssigneeLabel task={task} />
              {task.call_attempts > 0 ? <span>{t('attempts', { count: task.call_attempts })}</span> : null}
            </div>
            <TaskLinks task={task} />
            <div className="flex flex-wrap gap-2">
              {actions.map((action) => (
                <RegistryActionButton
                  key={action.id}
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  action={action}
                  record={task}
                  runContext={context}
                  access={access}
                />
              ))}
            </div>
          </li>
        ))}
      </ul>
      {dialog?.type === 'notReached' ? <TaskNotReachedDialog task={dialog.task} onClose={() => setDialog(null)} /> : null}
      {dialog?.type === 'reassign' ? <TaskReassignDialog task={dialog.task} onClose={() => setDialog(null)} /> : null}
    </>
  )
}
