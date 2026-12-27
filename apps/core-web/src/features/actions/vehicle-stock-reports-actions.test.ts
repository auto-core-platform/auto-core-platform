import { accessForRole } from '@/access/test-access'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { ENTITY_ACTION_IDS, executeEntityAction, filterEntityActions } from './entity-action'
import baseline from './registry-parity.baseline.json'
import {
  createVehicleStockReportsActions,
  listVehicleStockReportsActions,
  vehicleStockReportsBucketActionId,
  type VehicleStockReportsActionContext,
  type VehicleStockReportsActionRecord,
} from './vehicle-stock-reports-actions'

const t = ((key: string) => key) as unknown as TFunction<'vehicleStock'>

function makeContext(): VehicleStockReportsActionContext {
  return { navigate: vi.fn(), exportCsv: vi.fn(), exportVatCorrections: vi.fn(), changeTab: vi.fn(), setBucket: vi.fn(), changePage: vi.fn(), resetFilters: vi.fn() }
}

const record = (over: Partial<VehicleStockReportsActionRecord> = {}): VehicleStockReportsActionRecord => ({
  tab: 'age', page: 1, pageCount: 3, ...over,
})

describe('Vehicle stock reports registry actions (AUT-1167)', () => {
  it('leaves no grandfathered buttons for the reports page in the baseline', () => {
    expect((baseline as string[]).filter((entry) => entry.startsWith('pages/vehicle-stock/VehicleStockReportsPage.tsx'))).toEqual([])
  })

  it('gives every action a unique id and ids keep the id pattern', () => {
    const ids = listVehicleStockReportsActions(t).map((action) => action.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('vehicleStockReports.bucketOver180')
    expect(ids).toContain('vehicleStockReports.bucketMissingDate')
    expect(vehicleStockReportsBucketActionId('ALL')).toBe('vehicleStockReports.bucketAll')
  })

  it('shows the same enabled state in Cmd+K as on the page', () => {
    const actions = listVehicleStockReportsActions(t)
    const palette = (rec: VehicleStockReportsActionRecord) =>
      Object.fromEntries(
        mapRegistryActionsToPalette(actions, accessForRole('ADMIN'), rec, makeContext(), () => '').map((item) => [item.id, !item.disabled]),
      )
    const first = palette(record({ page: 1, pageCount: 3 }))
    expect(first['vehicleStockReports.previousPage']).toBe(false)
    expect(first['vehicleStockReports.nextPage']).toBe(true)
    expect(first['vehicleStockReports.exportCsv']).toBe(true)
    expect(first['vehicleStockReports.bucketOver90']).toBe(true)
    const last = palette(record({ page: 3, pageCount: 3, tab: 'margin' }))
    expect(last['vehicleStockReports.previousPage']).toBe(true)
    expect(last['vehicleStockReports.nextPage']).toBe(false)
    expect(last['vehicleStockReports.bucketAll']).toBe(false)
  })

  it('runs export, tab, bucket, page and navigation through the page handlers', () => {
    const context = makeContext()
    const { stock, exportCsv, showMargin, nextPage, previousPage, resetFilters, buckets } = createVehicleStockReportsActions(t)
    executeEntityAction(exportCsv, record(), context)
    executeEntityAction(showMargin, record(), context)
    executeEntityAction(nextPage, record(), context)
    executeEntityAction(previousPage, record({ page: 2 }), context)
    executeEntityAction(buckets[0], record(), context)
    executeEntityAction(resetFilters, record(), context)
    executeEntityAction(stock, record(), context)
    expect(context.exportCsv).toHaveBeenCalledTimes(1)
    expect(context.resetFilters).toHaveBeenCalledTimes(1)
    expect(context.changeTab).toHaveBeenCalledWith('margin')
    expect(context.changePage).toHaveBeenNthCalledWith(1, 1)
    expect(context.changePage).toHaveBeenNthCalledWith(2, -1)
    expect(context.setBucket).toHaveBeenCalledWith('over_90')
    expect(context.navigate).toHaveBeenCalledWith('/vehicle-stock')
  })

  it('keeps every action for roles with vehicle_stock.report.read and hides it without (AUT-1776)', () => {
    const actions = listVehicleStockReportsActions(t)
    // Margin tab and VAT corrections need vehicle_stock.report.margin: SALES keeps every other action.
    const salesActions = filterEntityActions(actions, accessForRole('SALES'), record({ page: 2 }))
    expect(salesActions).toHaveLength(actions.length - 2)
    expect(salesActions.map((action) => action.id)).not.toContain(ENTITY_ACTION_IDS.vehicleStockReportsShowMargin)
    expect(filterEntityActions(actions, accessForRole('ADMIN'), record({ page: 2 }))).toHaveLength(actions.length)
    expect(
      filterEntityActions(actions, accessForRole('ADMIN'), record({ page: 2 })).map((action) => action.id),
    ).toContain(ENTITY_ACTION_IDS.vehicleStockReportsShowMargin)
    expect(filterEntityActions(actions, accessForRole('TECH'), record({ page: 2 }))).toEqual([])
    // AUT-3609: ACCOUNTING gets everything but the way into the vehicle stock it may not open.
    expect(filterEntityActions(actions, accessForRole('ACCOUNTING'), record({ page: 2 })).map((action) => action.id)).toEqual(
      actions.map((action) => action.id).filter((id) => id !== ENTITY_ACTION_IDS.vehicleStockReportsStock),
    )
    expect(filterEntityActions(actions, accessForRole(null), record())).toEqual([])
    expect(mapRegistryActionsToPalette(actions, accessForRole(null), record(), makeContext(), () => '')).toEqual([])
  })
})
