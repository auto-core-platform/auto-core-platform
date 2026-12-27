// @vitest-environment node
import { accessForRole } from '@/access/test-access'
import { describe, expect, it, vi } from 'vitest'

import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { isRegisteredEntityActionId } from './entity-action'
import { createWorkshopKpiExportActions } from './workshop-kpi-actions'

const t = ((key: string) => key) as never

describe('workshop KPI export actions (AUT-1989)', () => {
  it('are registered ids, role-gated and enabled only with a loaded report', () => {
    const { exportWork, exportStock } = createWorkshopKpiExportActions(t)
    expect([exportWork.id, exportStock.id]).toEqual(['workshopKpi.exportWorkCsv', 'workshopKpi.exportStockCsv'])
    expect(isRegisteredEntityActionId(exportWork.id) && isRegisteredEntityActionId(exportStock.id)).toBe(true)
    expect(exportWork.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(exportWork.isAllowed(accessForRole(null))).toBe(false)
    expect(exportWork.isEnabled({ hasReport: false })).toBe(false)
    expect(exportStock.isEnabled({ hasReport: true })).toBe(true)
  })

  it('run the matching export through the Cmd+K palette', () => {
    const { exportWork, exportStock } = createWorkshopKpiExportActions(t)
    const context = { exportWork: vi.fn(), exportStock: vi.fn() }
    const items = mapRegistryActionsToPalette([exportWork, exportStock], accessForRole('ADMIN'), { hasReport: true }, context, () => '')
    expect(items.map((item) => item.label)).toEqual(['workshopKpi.exportWork', 'workshopKpi.exportStock'])
    items[1].onSelect()
    expect(context.exportStock).toHaveBeenCalledTimes(1)
    expect(context.exportWork).not.toHaveBeenCalled()
    items[0].onSelect()
    expect(context.exportWork).toHaveBeenCalledTimes(1)
  })

  it('WHEN the role may not see purchase prices THEN the stock CSV is not offered, also in Cmd+K (AUT-3137)', () => {
    const { exportWork, exportStock } = createWorkshopKpiExportActions(t)
    const sales = accessForRole('SALES')
    expect(exportWork.isAllowed(sales)).toBe(true)
    expect(exportStock.isAllowed(sales)).toBe(false)
    const items = mapRegistryActionsToPalette([exportWork, exportStock], sales, { hasReport: true }, { exportWork: vi.fn(), exportStock: vi.fn() }, () => '')
    expect(items.map((item) => item.label)).toEqual(['workshopKpi.exportWork'])
  })
})
