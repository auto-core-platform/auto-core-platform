import { describe, expect, it, vi, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import deReports from '../../../../../locales/de/reports.json'
import { isStaleOpenEntry, OpenEntriesCell, openEntriesForRow } from './workshop-kpi-open-entries'

type Row = WorkshopKpiReport['data'][number]
type Entry = WorkshopKpiReport['open_labor_entries'][number]

const row = (over: Partial<Row>): Row => ({
  key: 'm1', period: '2026-11-07–2026-12-06', mechanic_id: 'm1', mechanic_name: 'Florian', mechanic_inactive: false,
  available_hours: '0.00', clocked_hours: '0.00', sold_hours: '0.00', labor_net_revenue: '0.00', parts_net_revenue: '0.00',
  utilisation_percent: null, productivity_percent: null, closed_orders: 0, average_net_revenue_per_order: null,
  open_labor_entry_count: 1, ...over,
})
const old: Entry = {
  id: 'e1', period: '2026-11-07–2026-12-06', mechanic_id: 'm1', mechanic_name: 'Florian', started_at: '2026-10-01T08:00:00.000Z',
  task_title: 'Bremsbeläge', workshop_order_id: 'order-3', order_number: 'WO-2026-0003',
}
const recent: Entry = { ...old, id: 'e2', mechanic_id: 'm2', mechanic_name: 'Grok', started_at: '2026-12-06T07:00:00.000Z', workshop_order_id: 'order-4' }

afterEach(() => vi.useRealTimers())

describe('open time entries', () => {
  it('filters by mechanic and period; the total row shows all', () => {
    expect(openEntriesForRow([old, recent], row({}))).toEqual([old])
    expect(openEntriesForRow([old, recent], row({ key: 'total', mechanic_id: null }))).toEqual([old, recent])
    expect(openEntriesForRow([old], row({ period: 'other' }))).toEqual([])
  })

  it('marks entries older than 24 hours', () => {
    const now = new Date('2026-12-06T08:00:00.000Z').getTime()
    expect(isStaleOpenEntry(old, now)).toBe(true)
    expect(isStaleOpenEntry(recent, now)).toBe(false)
  })

  it('shows a plain zero without a trigger', () => {
    render(<MemoryRouter><OpenEntriesCell row={row({ open_labor_entry_count: 0 })} entries={[]} timezone="Europe/Vienna" /></MemoryRouter>)
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('opens the entry list with start time, order link and stale marker', async () => {
    render(<MemoryRouter><OpenEntriesCell row={row({})} entries={[old]} timezone="Europe/Vienna" /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: '1 offene Zeiten anzeigen' }))
    const link = await screen.findByRole('link', { name: /WO-2026-0003 · Bremsbeläge/ })
    expect(link).toHaveAttribute('href', '/workshop/orders/order-3')
    expect(screen.getByText(/läuft seit 01\.10\.2026, 10:00/)).toBeInTheDocument()
    expect(screen.getByText(deReports.workshopKpi.openEntries.stale)).toBeInTheDocument()
  })
})
