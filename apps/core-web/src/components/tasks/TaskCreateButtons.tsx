import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createStaffTaskPageActions } from '@/features/actions/staff-task-actions'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'

export function TaskCreateButtons() {
  const { t } = useTranslation('tasks')
  const access = useAccess()
  const navigation = useRecordActionNavigation()
  const actions = useMemo(() => createStaffTaskPageActions(t), [t])
  return (
    <div className="flex flex-wrap gap-2">
      {[actions.callback, actions.create].map((action) => (
        <RegistryActionButton
          key={action.id}
          size="sm"
          className="min-h-11"
          action={action}
          record={{}}
          runContext={navigation}
          access={access}
        />
      ))}
    </div>
  )
}
