import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { kpiComparisonRanges } from '@/components/workshop/workshop-kpi-ranges'
import type { WorkshopKpiReport, WorkshopKpiReportRow } from '@/api/workshop-kpi-reports'
import { compareRange, deltaValue, KpiDelta, previousRowFor } from './workshop-kpi-compare'

const row = (key: string, utilisation: string | null): WorkshopKpiReportRow => ({
  key, period: 'x', period_start: '2026-11-01', period_end: '2026-11-30', period_partial: false, mechanic_id: key, mechanic_name: key, mechanic_inactive: false, mechanic_apprentice: false, figures_hidden: false, net_revenue: '156.50', mechanic_productive_percent: 100, utilisation_clocked_hours: '1', available_hours: '1', attended_hours: '0', clocked_hours: '1',
  sold_hours: '10.00', labor_net_revenue: '100.00', parts_net_revenue: '0', fees_net_revenue: '0', utilisation_percent: utilisation,
  productivity_percent: null, presence_utilisation_percent: null, missing_attendance_days: 0, closed_orders: 0, average_net_revenue_per_order: null, effective_hourly_rate: null, revenue_per_clocked_hour: null, open_labor_entry_count: 0,
})

describe('compareRange', () => {
  it('uses the same-length range directly before the current one', () => {
    expect(compareRange('previous', '2026-11-01', '2026-11-30')).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(compareRange('previous', '2026-03-01', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(compareRange('previous', '2026-01-01', '2026-03-31')).toEqual({ from: '2025-10-01', to: '2025-12-31' })
    expect(compareRange('previous', '2026-11-02', '2026-11-30')).toEqual({ from: '2026-10-04', to: '2026-11-01' })
    expect(compareRange('previous', '2026-12-01', '2026-12-07')).toEqual({ from: '2026-11-24', to: '2026-11-30' })
  })
  it('takes the same days one month earlier, like the dashboard card', () => {
    expect(compareRange('month', '2026-12-01', '2026-12-18')).toEqual({ from: '2026-11-01', to: '2026-11-18' })
    expect(compareRange('month', '2026-01-01', '2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-05' })
    expect(compareRange('month', '2026-03-01', '2026-03-30')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(compareRange('month', '2026-11-01', '2026-11-30')).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    for (const day of [1, 2, 19, 31]) {
      const card = kpiComparisonRanges(new Date(2026, 2, day))
      expect(compareRange('month', card.current.from, card.current.to)).toEqual(card.previous)
    }
  })
  it('shifts by one year, clamping 29.02.', () => {
    expect(compareRange('year', '2028-02-01', '2028-02-29')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
  })
  it('is null when off or the range is invalid', () => {
    expect(compareRange('off', '2026-11-01', '2026-11-30')).toBeNull()
    expect(compareRange('previous', '2026-11-30', '2026-11-01')).toBeNull()
    expect(compareRange('year', '2026-11-30', '2026-11-01')).toBeNull()
  })
})

describe('deltas', () => {
  it('computes the difference and handles missing values', () => {
    expect(deltaValue('utilisation', row('a', '83.30'), row('a', '79.10'))).toBeCloseTo(4.2)
    expect(deltaValue('utilisation', row('a', '83.30'), row('a', null))).toBeNull()
    expect(deltaValue('utilisation', row('a', '83.30'), undefined)).toBeNull()
  })
  it('matches mechanics by key, only totals for week/month', () => {
    const prev = { data: [row('a', '1')], totals: row('total', '2') } as unknown as WorkshopKpiReport
    expect(previousRowFor(row('a', '1'), prev, 'mechanic')?.key).toBe('a')
    expect(previousRowFor(row('a', '1'), prev, 'week')).toBeUndefined()
    expect(previousRowFor(row('total', '1'), prev, 'week')?.key).toBe('total')
  })
  it('formats the euro delta', () => {
    render(<KpiDelta metric="laborNet" diff={-250} />)
    expect(screen.getByTestId('kpi-delta-laborNet').textContent).toMatch(/▼ −.*250,00/)
  })
  it('renders sign and arrow as text', () => {
    const { rerender } = render(<KpiDelta metric="utilisation" diff={4.2} />)
    expect(screen.getByTestId('kpi-delta-utilisation')).toHaveTextContent('▲ +4,2 Prozentpunkte')
    rerender(<KpiDelta metric="utilisation" diff={-1.5} />)
    expect(screen.getByTestId('kpi-delta-utilisation')).toHaveTextContent('▼ −1,5 Prozentpunkte')
  })
})
