// @vitest-environment node
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { WorkshopHoliday } from '@/api/workshop'
import { ENTITY_ACTION_IDS, filterEntityActions } from './entity-action'
import { createWorkshopHolidayRowActions } from './workshop-holiday-row-actions'

const t = ((key: string) => key) as unknown as TFunction<'settings'>
const holiday = {
  id: 'h-1',
  name: 'Heiligabend',
  observedOn: '2026-12-24',
  repeatsAnnually: false,
  isClosed: true,
  source: 'MANUAL',
} as WorkshopHoliday

function ids(role: FixtureRole | null): string[] {
  return filterEntityActions(createWorkshopHolidayRowActions(t), accessForRole(role), holiday).map((a) => a.id)
}

describe('createWorkshopHolidayRowActions', () => {
  it('offers edit to roles that may update workshop settings', () => {
    expect(ids('ADMIN')).toEqual([ENTITY_ACTION_IDS.workshopHolidayEdit])
  })

  it('offers nothing to a technician or without a role', () => {
    expect(ids('TECH')).toEqual([])
    expect(ids(null)).toEqual([])
  })

  it('edit opens the holiday', () => {
    const editHoliday = vi.fn()
    const [edit] = createWorkshopHolidayRowActions(t)
    void edit.run(holiday, { editHoliday })
    expect(editHoliday).toHaveBeenCalledWith(holiday)
  })
})
