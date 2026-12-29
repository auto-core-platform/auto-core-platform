import { describe, expect, it } from 'vitest'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { isStaleOpenEntry, openEntriesForRow } from './workshop-kpi-open-entries'

type Row = WorkshopKpiReport['data'][number]
type Entry = WorkshopKpiReport['open_labor_entries'][number]

const row = (over: Partial<Row>): Row => ({
  key: 'm1', period: '2026-11-07–2026-12-06', period_start: '2026-11-07', period_end: '2026-12-06', period_partial: false, mechanic_id: 'm1', mechanic_name: 'Florian', mechanic_inactive: false, mechanic_apprentice: false, figures_hidden: false, net_revenue: '156.50', mechanic_productive_percent: 100, utilisation_clocked_hours: '100',
  available_hours: '0.00', attended_hours: '0.00', clocked_hours: '0.00', sold_hours: '0.00', labor_net_revenue: '0.00', parts_net_revenue: '0.00', fees_net_revenue: '0.00', effective_hourly_rate: null, revenue_per_clocked_hour: null,
  utilisation_percent: null, productivity_percent: null, presence_utilisation_percent: null, missing_attendance_days: 0, closed_orders: 0, average_net_revenue_per_order: null,
  open_labor_entry_count: 1, ...over,
})
const old: Entry = {
  id: 'e1', period: '2026-11-07–2026-12-06', mechanic_id: 'm1', mechanic_name: 'Florian', started_at: '2026-10-01T08:00:00.000Z',
  task_title: 'Bremsbeläge', workshop_order_id: 'order-3', order_number: 'WO-2026-0003',
}
const recent: Entry = { ...old, id: 'e2', mechanic_id: 'm2', mechanic_name: 'Grok', started_at: '2026-12-06T07:00:00.000Z', workshop_order_id: 'order-4' }

describe('open time entries', () => {
  it('filters by mechanic and period; the total row shows all', () => {
    expect(openEntriesForRow([old, recent], row({}))).toEqual([old])
    expect(openEntriesForRow([old, recent], row({ key: 'total', mechanic_id: null }))).toEqual([old, recent])
    expect(openEntriesForRow([old], row({ period: 'other' }))).toEqual([])
    // week grouping: rows have no mechanic, only the period decides
    expect(openEntriesForRow([old, recent], row({ mechanic_id: null }))).toEqual([old, recent])
  })

  it('marks entries older than 24 hours', () => {
    const now = new Date('2026-12-06T08:00:00.000Z').getTime()
    expect(isStaleOpenEntry(old, now)).toBe(true)
    expect(isStaleOpenEntry(recent, now)).toBe(false)
  })
})
