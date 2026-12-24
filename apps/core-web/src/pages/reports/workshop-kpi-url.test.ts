import { describe, expect, it } from 'vitest'
import { workshopKpiReportPath } from './workshop-kpi-url'

describe('workshopKpiReportPath', () => {
  it('encodes range, site and grouping', () => {
    expect(workshopKpiReportPath({ siteId: 's1', from: '2026-12-01', to: '2026-12-06', groupBy: 'mechanic' })).toBe(
      '/workshop/reports/kpis?from=2026-12-01&to=2026-12-06&siteId=s1&groupBy=mechanic',
    )
  })
  it('carries the comparison mode when given', () => {
    expect(workshopKpiReportPath({ from: '2026-12-01', to: '2026-12-06', compare: 'month' })).toBe(
      '/workshop/reports/kpis?from=2026-12-01&to=2026-12-06&compare=month',
    )
  })
})
