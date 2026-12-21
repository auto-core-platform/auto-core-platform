import * as React from 'react'
import type { TFunction } from 'i18next'

import type { WorkshopHoliday } from '@/api/workshop'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { useRegistryRowBehaviour } from '@/features/actions/use-registry-row-behaviour'
import { createWorkshopHolidayRowActions } from '@/features/actions/workshop-holiday-row-actions'

type HolidayRowBehaviourArgs = {
  rows: readonly WorkshopHoliday[]
  canManage: boolean
  t: TFunction<'settings'>
  onEdit: (holiday: WorkshopHoliday) => void
  onDelete: (id: string) => void
}

/** Row click, row menu and Cmd+K of the holiday list: edit is a registry action, delete an inline menu entry. */
export function useHolidayRowBehaviour({ rows, canManage, t, onEdit, onDelete }: HolidayRowBehaviourArgs) {
  const access = useActionAccess()
  const definitions = React.useMemo(() => createWorkshopHolidayRowActions(t), [t])
  const runContext = React.useMemo(() => ({ editHoliday: onEdit }), [onEdit])
  const tableBehaviour = React.useMemo(
    () => ({ onRowClick: canManage ? onEdit : undefined }),
    [canManage, onEdit],
  )
  usePublishMountedRecordActions('workshop_holiday', rows, definitions, runContext, access, t('workshopHours.holidays.title'))
  const registry = useRegistryRowBehaviour({ access, definitions, runContext, tableBehaviour })

  return React.useMemo(
    () => ({
      ...registry,
      getRowContextActions: (row: WorkshopHoliday) => [
        ...(registry.getRowContextActions?.(row) ?? []),
        ...(canManage
          ? [{ label: t('workshopHours.holidays.delete'), destructive: true, onClick: () => onDelete(row.id) }]
          : []),
      ],
    }),
    [registry, canManage, t, onDelete],
  )
}
