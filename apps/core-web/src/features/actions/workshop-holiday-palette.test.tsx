import { cleanup, renderHook } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import type { WorkshopHoliday } from '@/api/workshop'
import { ENTITY_ACTION_IDS } from './entity-action'
import { useCurrentRecordActions, usePublishMountedRecordActions } from './use-current-record-actions'
import { createWorkshopHolidayRowActions } from './workshop-holiday-row-actions'

const t = ((key: string) => key) as unknown as TFunction<'settings'>
const holiday = { id: 'h-1', name: 'Heiligabend', observedOn: '2026-12-24', repeatsAnnually: false, isClosed: true, source: 'MANUAL' } as WorkshopHoliday
const definitions = createWorkshopHolidayRowActions(t)

function paletteFor(role: FixtureRole, editHoliday = vi.fn()) {
  const context = { editHoliday }
  const published = renderHook(() =>
    usePublishMountedRecordActions('workshop_holiday', [holiday], definitions, context, accessForRole(role), 'Feiertage'),
  )
  const palette = renderHook(() => useCurrentRecordActions({ entity: 'workshop_holiday', id: 'h-1' }))
  return { published, palette, editHoliday }
}

describe('holiday edit in Cmd+K', () => {
  afterEach(cleanup)

  it('lists "Bearbeiten" for a focused holiday row and opens the edit dialog', () => {
    const { palette, editHoliday } = paletteFor('ADMIN')
    expect(palette.result.current.map((item) => item.id)).toEqual([ENTITY_ACTION_IDS.workshopHolidayEdit])
    palette.result.current[0].onSelect()
    expect(editHoliday).toHaveBeenCalledWith(holiday)
  })

  it('lists nothing for a role without workshop settings access', () => {
    const { palette } = paletteFor('TECH')
    expect(palette.result.current).toEqual([])
  })
})
