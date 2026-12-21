import type { TFunction } from 'i18next'
import { Pencil } from 'lucide-react'

import type { WorkshopHoliday } from '@/api/workshop'
import { canManageWorkshopHolidays } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type WorkshopHolidayActionContext = {
  editHoliday: (holiday: WorkshopHoliday) => void
}

/** Row menu and Cmd+K action of the holiday list; same gate as the holiday API (`workshop.settings.update`). */
export function createWorkshopHolidayRowActions(
  t: TFunction<'settings'>,
): EntityActionDefinition<WorkshopHoliday, WorkshopHolidayActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workshopHolidayEdit,
      kind: 'dialog',
      label: t('workshopHours.holidays.edit'),
      icon: Pencil,
      isAllowed: canManageWorkshopHolidays,
      isEnabled: () => true,
      run: (holiday, { editHoliday }) => editHoliday(holiday),
    },
  ]
}
