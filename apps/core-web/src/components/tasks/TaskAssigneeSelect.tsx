import { useTranslation } from 'react-i18next'
import { useStaffTaskAssignees, type AssignStaffTaskInput, type StaffTaskRole } from '@/api/staff-tasks'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export const ASSIGNEE_ME = 'me'

export function assigneeInput(value: string): AssignStaffTaskInput {
  if (value.startsWith('role:')) return { assignee_role: value.slice('role:'.length) as StaffTaskRole }
  if (value.startsWith('member:')) return { assignee_member_id: value.slice('member:'.length) }
  return {}
}

/** A person or a role at the active site, or at the site of `taskId`. `withMe` adds "Mich", the default of a new task. */
export function TaskAssigneeSelect({
  id,
  value,
  onChange,
  withMe = false,
  taskId,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  withMe?: boolean
  taskId?: string
}) {
  const { t } = useTranslation('tasks')
  const { data } = useStaffTaskAssignees(true, taskId)
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t('fields.assignee')}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="max-sm:min-h-11">
          <SelectValue placeholder={t('assignee.person')} />
        </SelectTrigger>
        <SelectContent>
          {withMe ? <SelectItem value={ASSIGNEE_ME}>{t('assignee.me')}</SelectItem> : null}
          {data?.members
            .filter((member) => !withMe || member.id !== data.me)
            .map((member) => (
              <SelectItem key={member.id} value={`member:${member.id}`}>
                {member.name}
              </SelectItem>
            ))}
          {data?.roles.map((role) => (
            <SelectItem key={role} value={`role:${role}`}>
              {t('assignee.role', { role: t(`roles.${role as 'ADMIN'}`) })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
