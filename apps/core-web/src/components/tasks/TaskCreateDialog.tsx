import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreateStaffTask, type StaffTaskRecordLink } from '@/api/staff-tasks'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { ASSIGNEE_ME, assigneeInput, TaskAssigneeSelect } from './TaskAssigneeSelect'
import { TaskDueFields, useDueProblem } from './TaskDueFields'
import { TaskFormFooter } from './TaskFormFooter'

const TEXT_MAX_LENGTH = 500

type Props = {
  kind: 'TASK' | 'CALLBACK'
  links: StaffTaskRecordLink[]
  onClose: () => void
}

/** New task or callback. Due today and for the caller unless changed, so a callback is saved with one click. */
export function TaskCreateDialog({ kind, links, onClose }: Props) {
  const { t } = useTranslation('tasks')
  const isCallback = kind === 'CALLBACK'
  const [text, setText] = useState(isCallback ? t('callbackText') : '')
  const [due, setDue] = useState({ day: todayInputValue(), time: '' })
  const [urgent, setUrgent] = useState(false)
  const [assignee, setAssignee] = useState(ASSIGNEE_ME)
  const create = useCreateStaffTask()
  const dueProblem = useDueProblem(due.day)
  const reason = text.trim() ? dueProblem : t('reasons.textRequired')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (reason !== null || create.isPending) return
    try {
      await create.mutateAsync({
        kind,
        priority: urgent ? 'URGENT' : 'NORMAL',
        text: text.trim(),
        due_on: due.day,
        due_time: due.time || undefined,
        ...assigneeInput(assignee),
        ...Object.fromEntries(links.map((link) => [`${link.type}_id`, link.id])),
      })
      toast.success(t('toasts.created'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.createFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[480px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{isCallback ? t('dialog.callback') : t('dialog.task')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          {links.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('fields.linked', { links: links.map((link) => t(`links.${link.type}`)).join(', ') })}
            </p>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="staff-task-text" className={REQUIRED_LABEL_CLASS}>
              {t('fields.text')}
            </Label>
            <Textarea
              id="staff-task-text"
              aria-required
              rows={2}
              maxLength={TEXT_MAX_LENGTH}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          <TaskDueFields idPrefix="staff-task" label={t('fields.due')} value={due} onChange={setDue} />
          <TaskAssigneeSelect id="staff-task-assignee" value={assignee} onChange={setAssignee} withMe />
          <Label htmlFor="staff-task-urgent" className="flex min-h-11 items-center gap-2">
            <Checkbox id="staff-task-urgent" checked={urgent} onCheckedChange={(value) => setUrgent(value === true)} />
            {t('fields.urgent')}
          </Label>
          <TaskFormFooter
            idPrefix="staff-task"
            actionId={isCallback ? ENTITY_ACTION_IDS.taskCallback : ENTITY_ACTION_IDS.taskCreate}
            submitLabel={t('buttons.save')}
            reason={reason}
            pending={create.isPending}
            onCancel={onClose}
          />
        </form>
      </DialogContent>
    </Dialog>
  )
}
