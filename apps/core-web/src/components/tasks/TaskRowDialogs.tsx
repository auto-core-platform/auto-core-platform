import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useStaffTaskResult } from '@/api/staff-task-result'
import { useAssignStaffTask, type StaffTask } from '@/api/staff-tasks'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { todayInputValue } from '@/lib/date-utils'
import { assigneeInput, TaskAssigneeSelect } from './TaskAssigneeSelect'
import { TaskDueFields, useDueProblem } from './TaskDueFields'
import { TaskFormFooter } from './TaskFormFooter'

type Props = { task: StaffTask; onClose: () => void }

function TaskDialogFrame({
  title,
  task,
  onClose,
  children,
}: Props & { title: string; children: React.ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[420px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground break-words">{task.text}</p>
        {children}
      </DialogContent>
    </Dialog>
  )
}

function tomorrowInputValue(): string {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  return todayInputValue(tomorrow)
}

/** "Nicht erreicht": the callback stays open and moves to a new time, tomorrow unless changed. */
export function TaskNotReachedDialog({ task, onClose }: Props) {
  const { t } = useTranslation('tasks')
  const [due, setDue] = useState({ day: tomorrowInputValue(), time: task.due_time ?? '' })
  const result = useStaffTaskResult()
  const reason = useDueProblem(due.day)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (reason !== null || result.isPending) return
    try {
      await result.mutateAsync({ id: task.id, result: 'NOT_REACHED', due_on: due.day, due_time: due.time || undefined })
      toast.success(t('toasts.moved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.failed')))
    }
  }

  return (
    <TaskDialogFrame title={t('dialog.notReached')} task={task} onClose={onClose}>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <TaskDueFields idPrefix="staff-task-retry" label={t('fields.newDue')} value={due} onChange={setDue} />
        <TaskFormFooter
          idPrefix="staff-task-retry"
          actionId={ENTITY_ACTION_IDS.taskNotReached}
          submitLabel={t('buttons.move')}
          reason={reason}
          pending={result.isPending}
          onCancel={onClose}
        />
      </form>
    </TaskDialogFrame>
  )
}

export function TaskReassignDialog({ task, onClose }: Props) {
  const { t } = useTranslation('tasks')
  const [assignee, setAssignee] = useState('')
  const assign = useAssignStaffTask()
  const reason = assignee ? null : t('reasons.assigneeRequired')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (reason !== null || assign.isPending) return
    try {
      await assign.mutateAsync({ id: task.id, ...assigneeInput(assignee) })
      toast.success(t('toasts.reassigned'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.failed')))
    }
  }

  return (
    <TaskDialogFrame title={t('dialog.reassign')} task={task} onClose={onClose}>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <TaskAssigneeSelect id="staff-task-reassign" taskId={task.id} value={assignee} onChange={setAssignee} />
        <TaskFormFooter
          idPrefix="staff-task-reassign"
          actionId={ENTITY_ACTION_IDS.taskReassign}
          submitLabel={t('buttons.reassign')}
          reason={reason}
          pending={assign.isPending}
          onCancel={onClose}
        />
      </form>
    </TaskDialogFrame>
  )
}
