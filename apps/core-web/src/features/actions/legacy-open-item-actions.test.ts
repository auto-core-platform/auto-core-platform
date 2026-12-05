// @vitest-environment node
import { accessForRole } from '@/access/test-access'
import { describe, expect, it, vi } from 'vitest'

import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { isRegisteredEntityActionId } from './entity-action'
import { createLegacyOpenItemsExportAction } from './legacy-open-item-actions'

const t = ((key: string) => key) as never

describe('legacy open items export action', () => {
  it('is a registered id and limited to the roles that may read the list', () => {
    const action = createLegacyOpenItemsExportAction(t)
    expect(action.id).toBe('legacyOpenItems.exportCsv')
    expect(isRegisteredEntityActionId(action.id)).toBe(true)
    expect((['OWNER', 'ADMIN', 'ACCOUNTING'] as const).map((role) => action.isAllowed(accessForRole(role)))).toEqual([true, true, true])
    expect((['SALES', 'TECH', null] as const).map((role) => action.isAllowed(accessForRole(role)))).toEqual([false, false, false])
  })

  it('is enabled only when there is something to export', () => {
    const action = createLegacyOpenItemsExportAction(t)
    expect(action.isEnabled({ hasItems: true })).toBe(true)
    expect(action.isEnabled({ hasItems: false })).toBe(false)
  })

  it('shows up in the Cmd+K palette for permitted roles and runs the export', () => {
    const action = createLegacyOpenItemsExportAction(t)
    const exportCsv = vi.fn()
    const items = mapRegistryActionsToPalette([action], accessForRole('ACCOUNTING'), { hasItems: true }, { exportCsv }, () => '')
    expect(items).toHaveLength(1)
    items[0].onSelect()
    expect(exportCsv).toHaveBeenCalledTimes(1)
    expect(mapRegistryActionsToPalette([action], accessForRole('SALES'), { hasItems: true }, { exportCsv }, () => '')).toEqual([])
  })
})
