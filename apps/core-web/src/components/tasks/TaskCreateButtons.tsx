import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createStaffTaskPageActions } from '@/features/actions/staff-task-actions'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'

const COMPACT = {
  label: '',
  iconClassName: 'mr-0',
  variant: 'ghost',
  size: 'icon',
  className: 'size-8 pointer-coarse:size-11',
} as const

/** `compact`: icons only, for the title line of a narrow card. */
export function TaskCreateButtons({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation('tasks')
  const access = useAccess()
  const navigation = useRecordActionNavigation()
  const actions = useMemo(() => createStaffTaskPageActions(t), [t])
  return (
    <div className={compact ? 'flex shrink-0' : 'flex flex-wrap gap-2'}>
      {[actions.callback, actions.create].map((action) => (
        <RegistryActionButton
          key={action.id}
          {...(compact ? COMPACT : { size: 'sm', className: 'min-h-11' })}
          aria-label={compact ? action.label : undefined}
          title={compact ? action.label : undefined}
          action={action}
          record={{}}
          runContext={navigation}
          access={access}
        />
      ))}
    </div>
  )
}
