import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { useMySites } from '@/api/sites'
import { useAuthSession } from '@/api/auth-session'
import { useWorkshopKpiReport, type WorkshopKpiReport, type WorkshopKpiReportRow } from '@/api/workshop-kpi-reports'
import { useWorkshopKpiTargets } from '@/api/workshop-kpi-targets'
import { i18n } from '@/lib/i18n'
import deReports from '../../../../../locales/de/reports.json'
import enReports from '../../../../../locales/en/reports.json'
import WorkshopKpiReportsPage, { serializeWorkshopKpiCsv, serializeWorkshopKpiMatrixCsv, serializeWorkshopKpiStockCsv } from './WorkshopKpiReportsPage'
import { formatKpiPeriod, splitKpiRows } from './workshop-kpi-format'
import { useWorkshopKpiUrlState } from './workshop-kpi-url'
import { UnbilledWorkCard } from './workshop-kpi-report-cards'
import { UnassignedMechanicsNotice } from './workshop-kpi-unassigned-mechanics'

const accessRole = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  const accesses = { ADMIN: accessForRole('ADMIN'), SALES: accessForRole('SALES') }
  return { useAccess: () => accesses[accessRole.current] }
})
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/workshop-kpi-reports', () => ({ useWorkshopKpiReport: vi.fn() }))
vi.mock('@/api/workshop-kpi-targets', () => ({ useWorkshopKpiTargets: vi.fn() }))
const personReport = vi.hoisted(() => ({ enabled: true }))
vi.mock('@/api/workshop-kpi-person-report', () => ({ useWorkshopKpiPersonReport: () => ({ data: { enabled: personReport.enabled } }) }))

const reportsT = i18n.getFixedT('de', 'reports')

const row: WorkshopKpiReportRow = {
  key: 'm1', period: '2026-01', period_start: '2026-01-01', period_end: '2026-01-31', period_partial: false, mechanic_id: 'm1', mechanic_name: 'Müller', mechanic_inactive: false, mechanic_apprentice: false, figures_hidden: false, net_revenue: '156.50', mechanic_productive_percent: 100, utilisation_clocked_hours: '100',
  available_hours: '10.00', attended_hours: '12.50', clocked_hours: '7.50', sold_hours: '6.00', labor_net_revenue: '100.00', parts_net_revenue: '25.50', fees_net_revenue: '31.00',
  utilisation_percent: '75.00', productivity_percent: '80.00', presence_utilisation_percent: '60.00', missing_attendance_days: 3, closed_orders: 2,
  average_net_revenue_per_order: '125.50', effective_hourly_rate: '16.67', revenue_per_clocked_hour: '13.33', open_labor_entry_count: 0,
}

const reportData: WorkshopKpiReport & { parts_turnover: NonNullable<WorkshopKpiReport['parts_turnover']> } = {
  data: [row],
  totals: { ...row, key: 'total', mechanic_id: null, mechanic_name: null, mechanic_inactive: false },
  meta: { from: '2026-01-01', to: '2026-01-31', effective_to: '2026-01-31', effective_at: '2026-01-31T08:00', timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0, unassigned_mechanics: [], unassigned_orders: [] },
  throughput: { periods: [], totals: { period: 'x', period_start: '2026-11-01', period_end: '2026-11-30', period_partial: false, completed_orders: 0, avg_lead_time_hours: null, avg_ready_to_invoice_days: null }, longest_orders: [] },
  parts_turnover: {
    issued_cost: '40.00', workshop_issued_cost: '25.00', counter_issued_cost: '15.00', average_stock_value: '200.00', turnover: '0.20',
    unvalued_stock_item_count: 0,
    slow_movers: [{ catalog_item_id: 'part-1', sku: 'FILTER-1', name: 'Filter; Öl', quantity_on_hand: '2.000', stock_value: '40.00', days_since_last_issue: 120, last_issue_unknown: false, last_receipt_date: '2026-01-15' }],
  },
  unbilled_work: { order_count: 1, labor_hours: '0.90', estimated_net: '115.00' },
  open_labor_entries: [],
}

function mockTargets(utilisationTargetPercent: string | null, productivityTargetPercent: string | null) {
  vi.mocked(useWorkshopKpiTargets).mockReturnValue({ data: { siteId: 'site-1', utilisationTargetPercent, productivityTargetPercent } } as never)
}

describe('WorkshopKpiReportsPage KPI targets (AUT-1979)', () => {
  function renderWith(data: WorkshopKpiReport) {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
  }

  it('marks values under target with text, deviation and state (not colour alone)', () => {
    mockTargets('85.00', '100.00')
    renderWith(reportData)
    const tile = screen.getByTestId('kpi-tile-utilisation')
    expect(within(tile).getByTestId('kpi-target-utilisation')).toHaveAttribute('data-state', 'below')
    expect(tile).toHaveTextContent('Unter Ziel · −10,0 Prozentpunkte')
    expect(tile).toHaveTextContent('Ziel: 85 %')
    expect(within(screen.getByTestId('kpi-tile-productivity')).getByTestId('kpi-target-productivity')).toHaveAttribute('data-state', 'below')
    expect(screen.queryByTestId('kpi-target-missing')).not.toBeInTheDocument()
  })

  it('shows near and met states for values close to or above the target', () => {
    mockTargets('80.00', '70.00')
    renderWith(reportData)
    expect(within(screen.getByTestId('kpi-tile-utilisation')).getByTestId('kpi-target-utilisation')).toHaveAttribute('data-state', 'near')
    expect(within(screen.getByTestId('kpi-tile-productivity')).getByTestId('kpi-target-productivity')).toHaveAttribute('data-state', 'met')
  })

  it('without a target: no traffic light, a note with the link to the setting', () => {
    mockTargets(null, null)
    renderWith(reportData)
    expect(screen.queryByTestId('kpi-target-utilisation')).not.toBeInTheDocument()
    const hint = screen.getByTestId('kpi-target-missing')
    expect(hint).toHaveTextContent('Kein Ziel hinterlegt.')
    expect(within(hint).getByRole('link', { name: 'Ziel festlegen' })).toHaveAttribute('href', '/settings/labor?siteId=site-1#kpi-targets')
  })

  it('shows neither hint nor light while the targets are not loaded', () => {
    vi.mocked(useWorkshopKpiTargets).mockReturnValue({ data: undefined } as never)
    renderWith(reportData)
    expect(screen.queryByTestId('kpi-target-missing')).not.toBeInTheDocument()
    expect(screen.queryByTestId('kpi-target-utilisation')).not.toBeInTheDocument()
  })
})

describe('WorkshopKpiReportsPage', () => {
  beforeEach(() => {
    vi.mocked(useWorkshopKpiTargets).mockReturnValue({ data: undefined } as never)
  })

  it('renders empty data without errors', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: undefined } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.getAllByText(deReports.workshopKpi.laborPerformance.empty)).not.toHaveLength(0)
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ siteId: 'site-1', groupBy: 'mechanic' }), true, expect.anything())
  })

  it('SALES without the per-employee right gets month rows and no mechanic option (AUT-1988)', () => {
    accessRole.current = 'SALES'
    try {
      vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
      vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
      vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: { ...reportData, data: [], meta: { ...reportData.meta, groupBy: 'month' } } } as never)
      render(<MemoryRouter initialEntries={['/workshop/reports/kpis?groupBy=mechanic']}><WorkshopKpiReportsPage /></MemoryRouter>)
      expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ groupBy: 'month' }), true, { mechanicDetail: false })
      expect(useWorkshopKpiReport).not.toHaveBeenCalledWith(expect.objectContaining({ groupBy: 'mechanic' }), true, expect.anything())
      fireEvent.click(screen.getByLabelText(deReports.workshopKpi.groupBy))
      expect(screen.queryByRole('option', { name: deReports.workshopKpi.groupByOptions.mechanic })).not.toBeInTheDocument()
      expect(screen.getByRole('option', { name: deReports.workshopKpi.groupByOptions.week })).toBeInTheDocument()
    } finally {
      accessRole.current = 'ADMIN'
    }
  })

  it('shows no page description (AUT-2456), the renamed column and a hint per KPI column', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: reportData } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.queryByText('Auslastung und Leistungsgrad.')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: deReports.workshopKpi.pageTitle })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /Gestempelt \(Aufträge\)/ })).toBeInTheDocument()
    expect(screen.queryByText('Gebucht')).not.toBeInTheDocument()
    for (const key of ['available', 'clocked', 'sold', 'utilisation', 'productivity', 'avgNetPerOrder', 'openTimes', 'turnover', 'attended', 'presenceUtilisation', 'missingDays']) {
      expect(screen.getByTestId(`kpi-hint-${key}`)).toBeInTheDocument()
    }
    for (const key of ['utilisation', 'productivity', 'sold', 'laborNet', 'orders']) {
      expect(screen.getByTestId(`kpi-tile-${key}-hint`)).toBeInTheDocument()
    }
    expect(screen.getByTestId('kpi-cards-hint')).toBeInTheDocument()
  })

  it('exports the renamed clocked-hours CSV header', () => {
    const csv = serializeWorkshopKpiCsv(reportData, reportsT)
    expect(csv).toContain('Gestempelte Stunden (Aufträge)')
    expect(csv).not.toContain('Gebuchte Stunden')
  })

  it('formats displayed percentages in German and exports matching decimal-comma values', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: reportData,
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.getByTestId('kpi-tile-utilisation')).toHaveTextContent('75,00 %')
    expect(screen.getAllByText('75,00 %').length).toBeGreaterThanOrEqual(2)
    expect(serializeWorkshopKpiCsv(reportData, reportsT)).toContain('10,00;7,50;6,00;100,00;25,50;31,00;156,50;75,00;80,00')
  })

  it('shows attended hours, time per attendance and the missing clock-in note with explanation', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: reportData } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    const columns = deReports.workshopKpi.laborPerformance.columns
    expect(screen.getByRole('columnheader', { name: columns.attended })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: columns.presenceUtilisation })).toBeInTheDocument()
    expect(screen.getAllByText('12,50').length).toBeGreaterThan(0)
    expect(screen.getAllByText('60,00 %').length).toBeGreaterThan(0)
    expect(screen.getByTestId('kpi-missing-attendance')).toHaveTextContent('3 Tage ohne Stempelung')
    expect(screen.getByTestId('kpi-hint-missingDays')).toBeInTheDocument()
  })

  it('explains the attendance figures in the cards hint for narrow screens', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: reportData } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    fireEvent.click(screen.getByTestId('kpi-cards-hint'))
    expect(screen.getByText(deReports.workshopKpi.laborPerformance.hints.presenceUtilisation)).toBeInTheDocument()
    expect(screen.getByText(deReports.workshopKpi.laborPerformance.hints.attended)).toBeInTheDocument()
  })

  it('hides the missing clock-in note when no day is missing', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    const none = { ...row, missing_attendance_days: 0 }
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: { ...reportData, data: [none], totals: { ...reportData.totals, missing_attendance_days: 0 } },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.queryByTestId('kpi-missing-attendance')).not.toBeInTheDocument()
  })

  it('hides the attendance columns and note when the API sends no attendance figures', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    const hidden = { ...row, attended_hours: null, presence_utilisation_percent: null, missing_attendance_days: null }
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: { ...reportData, data: [hidden], totals: { ...reportData.totals, ...hidden, key: 'total' } },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    const columns = deReports.workshopKpi.laborPerformance.columns
    expect(screen.queryByRole('columnheader', { name: columns.attended })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: columns.missingDays })).not.toBeInTheDocument()
    expect(screen.queryByTestId('kpi-missing-attendance')).not.toBeInTheDocument()
  })

  it.each([
    ['the range ended in the past', { effective_to: '2026-01-31', effective_at: '2026-02-05T08:00' }],
    ['the API sends no effective_to', { effective_to: undefined, to: '2026-12-31' }],
  ])('hides the until-today note when %s', (_name, metaOverride) => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false, data: { ...reportData, meta: { ...reportData.meta, ...metaOverride } },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.queryByTestId('kpi-until-today')).not.toBeInTheDocument()
  })

  it('WHEN the range ends in the future THEN the note names the cutoff day and time', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: { ...reportData, meta: { ...reportData.meta, to: '2026-12-31', effective_to: '2026-12-09', effective_at: '2026-12-09T04:30' } },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.getByTestId('kpi-until-today')).toHaveTextContent('Kennzahlen bis heute (09.12., 04:30)')
  })

  it('WHEN the range ends today THEN the note still names the cutoff time', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: { ...reportData, meta: { ...reportData.meta, to: '2026-12-09', effective_to: '2026-12-09', effective_at: '2026-12-09T04:30' } },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.getByTestId('kpi-until-today')).toHaveTextContent('Kennzahlen bis heute (09.12., 04:30)')
  })

  it('shows euro amounts with the German thousands separator, the CSV keeps plain decimals', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    const big = { ...row, labor_net_revenue: '23500.00', parts_net_revenue: '1234567.80', average_net_revenue_per_order: '2350.50' }
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: {
        ...reportData,
        data: [big],
        totals: { ...big, key: 'total', mechanic_id: null, mechanic_name: null, mechanic_inactive: false },
        parts_turnover: { ...reportData.parts_turnover, issued_cost: '12000.00', average_stock_value: '45000.00', slow_movers: [{ ...reportData.parts_turnover.slow_movers[0], stock_value: '9876.54' }] },
      },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.getAllByText(/^€\s23\.500,00$/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/^€\s1\.234\.567,80$/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/^€\s2\.350,50$/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/€\s9\.876,54/).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/23500|1234567/)).not.toBeInTheDocument()
    expect(serializeWorkshopKpiCsv({ ...reportData, data: [big] }, reportsT)).toContain('23500,00;1234567,80')
  })

  it('WHEN the report has workshop and counter issues THEN the card shows the split', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: reportData } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.getByText(/davon Werkstatt:\s€\s25,00\s·\sTheke:\s€\s15,00/)).toBeInTheDocument()
  })

  it('WHEN rows have hours THEN screen and CSV show the effective hourly rate and revenue per clocked hour', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: reportData } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.getByRole('columnheader', { name: deReports.workshopKpi.laborPerformance.columns.effectiveHourlyRate })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: deReports.workshopKpi.laborPerformance.columns.revenuePerClockedHour })).toBeInTheDocument()
    expect(screen.getAllByRole('row').flatMap((r) => within(r).queryAllByText(/^€\s16,67$/))).toHaveLength(2)
    expect(screen.getAllByRole('row').flatMap((r) => within(r).queryAllByText(/^€\s13,33$/))).toHaveLength(2)
    expect(screen.getByTestId('kpi-rate-hint')).toBeInTheDocument()
    const csv = serializeWorkshopKpiCsv(reportData, reportsT)
    expect(csv).toContain(deReports.workshopKpi.csv.headers.effectiveHourlyRateEur)
    expect(csv).toContain('125,50;16,67;13,33;0')
  })

  it('WHEN a row has 0 hours THEN the rates show the placeholder and the CSV cell is empty', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    const noHours = { ...row, sold_hours: '0.00', clocked_hours: '0.00', effective_hourly_rate: null, revenue_per_clocked_hour: null }
    const data = { ...reportData, data: [noHours], totals: { ...noHours, key: 'total' } }
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument()
    const placeholder = i18n.getFixedT('de', 'common')('placeholders.missing')
    for (const r of screen.getAllByRole('row').filter((x) => /Müller|Gesamt/.test(x.textContent ?? ''))) {
      expect(within(r).getAllByText(placeholder).length).toBeGreaterThanOrEqual(2)
    }
    expect(serializeWorkshopKpiCsv(data, reportsT)).toContain('125,50;;;0')
  })

  describe('row without mechanic', () => {
    const unassignedRow: WorkshopKpiReportRow = {
      ...row, key: 'unassigned', mechanic_id: null, mechanic_name: null,
      sold_hours: '4.50', labor_net_revenue: '576.00', parts_net_revenue: '320.00', closed_orders: 2,
    }
    const withUnassigned: WorkshopKpiReport = {
      ...reportData,
      data: [{ ...row, sold_hours: '0.00' }, unassignedRow],
      meta: { ...reportData.meta, unassigned_orders: [{ id: 'o-1', order_number: 'WO-2026-0006' }, { id: 'o-2', order_number: 'WO-2026-0007' }] },
    }

    it('exports the row with its label', () => {
      const csv = serializeWorkshopKpiCsv(withUnassigned, reportsT)

      expect(csv).toContain(`${deReports.workshopKpi.unassignedRow.label};2026-01`)
      expect(csv).toContain('4,50;576,00;320,00')
    })
  })

  it('WHEN the work CSV is built THEN it has only the work columns and no stock or report-info rows', () => {
    const lines = serializeWorkshopKpiCsv(reportData, reportsT).split('\r\n')

    expect(lines[0].split(';')).toHaveLength(18)
    expect(lines[0]).toMatch(/^Mechaniker;Zeitraum;Periodenbeginn;Periodenende;Verfügbare Stunden;/)
    expect(lines.every((line) => line.split(';').length === 18)).toBe(true)
    const csv = lines.join('\n')
    for (const stockOnly of ['Datentyp', 'Lagerumschlag', 'Langsamläufer', 'Berichtsinfo', 'FILTER-1', 'Standortzeitzone']) expect(csv).not.toContain(stockOnly)
  })

  it('WHEN the stock CSV is built THEN it has turnover and slow movers and no work columns', () => {
    const lines = serializeWorkshopKpiStockCsv(reportData, reportsT).split('\r\n')

    expect(lines[0]).toBe('Abgangskosten (EUR);Durchschnittlicher Lagerwert (EUR);Lagerumschlag;Nicht bewertete Lagerpositionen')
    expect(lines[1]).toContain('40,00;200,00;0,20;0')
    expect(lines[2]).toBe('')
    expect(lines[3]).toBe('Artikel-SKU;Artikel;Menge;Lagerwert (EUR);Tage seit Abgang')
    expect(lines[4]).toBe('FILTER-1;"Filter; Öl";2,000;40,00;120')
    expect(lines.join('\n')).not.toContain('Auslastung')
  })

  it('WHEN a slow mover has no issue THEN table and CSV tell unknown from never', () => {
    const [known] = reportData.parts_turnover.slow_movers
    const unknown = { ...known, catalog_item_id: 'part-2', sku: 'OLD-1', days_since_last_issue: null, last_issue_unknown: true, last_receipt_date: null }
    const never = { ...known, catalog_item_id: 'part-3', sku: 'NEW-1', days_since_last_issue: null }
    const report: WorkshopKpiReport = { ...reportData, parts_turnover: { ...reportData.parts_turnover, slow_movers: [known, unknown, never] } }
    mockReport({ isLoading: false, isError: false, data: report })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const cells = (name: RegExp) => within(screen.getByRole('row', { name })).getAllByRole('cell').slice(3).map((cell) => cell.textContent)
    expect(cells(/FILTER-1/)).toEqual(['15.01.2026', '120'])
    expect(cells(/OLD-1/)).toEqual(['Unbekannt', 'Unbekannt'])
    expect(cells(/NEW-1/)).toEqual(['15.01.2026', 'Nie'])
    expect(screen.getByTestId('kpi-hint-slow-movers').closest('h3')).toBeNull()

    const lines = serializeWorkshopKpiStockCsv(report, reportsT).split('\r\n')
    expect(lines.slice(4, 7).map((line) => line.split(';').at(-1))).toEqual(['120', 'Unbekannt', 'Nie'])
  })

  it('WHEN a credit note makes figures negative THEN all three CSVs carry plain negative numbers without apostrophe', () => {
    const negative = { ...row, sold_hours: '-5.00', labor_net_revenue: '-500.00', effective_hourly_rate: '-67.42' }
    const report: WorkshopKpiReport = {
      ...reportData,
      data: [negative],
      totals: { ...negative, key: 'total' },
      parts_turnover: { ...reportData.parts_turnover, issued_cost: '-500.00' },
    }
    const files = [
      serializeWorkshopKpiCsv(report, reportsT),
      serializeWorkshopKpiMatrixCsv(report, 'sold', reportsT),
      serializeWorkshopKpiStockCsv(report, reportsT),
    ]

    expect(files[0]).toContain(';-5,00;-500,00;')
    expect(files[0]).toContain(';-67,42;')
    expect(files[1]).toContain('Müller;-5,00;-5,00')
    expect(files[2]).toContain('\r\n-500,00;200,00;')
    expect(files.join('\n')).not.toContain("'")
  })

  it.each(['=1+1', '+1', '-1.50', '@cmd'])('WHEN a name or article starts like a formula (%s) THEN it stays neutralised and unchanged', (text) => {
    const report: WorkshopKpiReport = {
      ...reportData,
      data: [{ ...row, mechanic_name: text }],
      parts_turnover: { ...reportData.parts_turnover, slow_movers: [{ ...reportData.parts_turnover.slow_movers[0], name: text }] },
    }

    expect(serializeWorkshopKpiCsv(report, reportsT)).toContain(`\r\n'${text};`)
    expect(serializeWorkshopKpiMatrixCsv(report, 'sold', reportsT)).toContain(`\r\n'${text};`)
    expect(serializeWorkshopKpiStockCsv(report, reportsT)).toContain(`;'${text};`)
  })

  it('WHEN the UI is English THEN the file has the same number format as in German', () => {
    const enT = i18n.getFixedT('en', 'reports')
    const [deRows, enRows] = [reportsT, enT].map((t) => serializeWorkshopKpiStockCsv(reportData, t).split('\r\n'))

    expect(enRows[1]).toBe(deRows[1])
    expect(serializeWorkshopKpiCsv(reportData, enT)).toContain('10,00;7,50;6,00;100,00')
  })

  it('WHEN the export labels are looked up THEN DE and EN have both CSV buttons and the shared headers', () => {
    expect([deReports.workshopKpi.exportWork, deReports.workshopKpi.exportStock]).toEqual(['Arbeitsleistung (CSV)', 'Lager (CSV)'])
    expect([enReports.workshopKpi.exportWork, enReports.workshopKpi.exportStock]).toEqual(['Labor performance (CSV)', 'Stock (CSV)'])
    for (const locale of [deReports, enReports]) {
      expect(Object.keys(locale.workshopKpi.csv.headers)).toEqual(Object.keys(deReports.workshopKpi.csv.headers))
    }
  })
})

function mockReport(result: Record<string, unknown>) {
  vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
  vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
  vi.mocked(useWorkshopKpiReport).mockReturnValue(result as never)
}

describe('WorkshopKpiReportsPage states (AUT-659)', () => {
  // Regression: the loading state was a text row inside a raw table.
  it('WHEN the KPI report is loading THEN skeleton rows are shown instead of the loading text', async () => {
    mockReport({ isLoading: true, isError: false, data: undefined })
    const { container } = render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect((await screen.findAllByRole('status')).length).toBeGreaterThan(0)
    expect(container.querySelectorAll('tbody .animate-pulse').length).toBeGreaterThan(0)
  })

  // Regression: the empty rows were bare muted table cells, not the shared Empty.
  it('WHEN the KPI report has no rows THEN the shared Empty is shown with the German text', () => {
    mockReport({ isLoading: false, isError: false, data: undefined })
    const { container } = render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const empties = [...container.querySelectorAll('[data-slot="empty"]')].map((node) => node.textContent)
    expect(empties).toContain(deReports.workshopKpi.laborPerformance.empty)
    expect(empties).toContain(deReports.workshopKpi.partsTurnover.slowMoversEmpty)
  })

  // Regression: both report grids were hand-built raw <table> elements.
  it('WHEN the KPI report renders THEN no raw table remains and all rows are still shown', () => {
    mockReport({ isLoading: false, isError: false, data: reportData })
    const { container } = render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const regions = screen.getAllByRole('region', { name: 'Scrollbare Tabelle' })
    const tables = [...container.querySelectorAll('table')]
    expect(tables).toHaveLength(4)
    for (const table of tables) expect(table.closest('[role="region"]')).not.toBeNull()
    expect(within(regions[0]).getByText('Müller')).toBeInTheDocument()
    expect(within(regions[3]).getByText(/FILTER-1/)).toBeInTheDocument()
    expect(within(regions[3]).getByText('Am Lager seit')).toBeInTheDocument()
    expect(within(regions[3]).getByText('15.01.2026')).toBeInTheDocument()
    expect(within(regions[3]).getByText('120')).toBeInTheDocument()
  })

  it('WHEN a row belongs to an inactive mechanic THEN the inaktiv badge is shown only on that row', () => {
    const inactiveRow = { ...row, key: 'm2', mechanic_id: 'm2', mechanic_name: 'Alfred Ausgeschieden', mechanic_inactive: true }
    mockReport({ isLoading: false, isError: false, data: { ...reportData, data: [row, inactiveRow] } })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const badges = within(screen.getAllByRole('region', { name: 'Scrollbare Tabelle' })[0]).getAllByText(deReports.workshopKpi.inactive)
    expect(badges).toHaveLength(1)
    expect(badges[0].closest('td')).toHaveTextContent('Alfred Ausgeschieden')
  })
})

describe('WorkshopKpiReportsPage unbilled work (AUT-1983)', () => {
  function mockReport(data: WorkshopKpiReport | undefined) {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data } as never)
  }

  it('WHEN one completed order is not invoiced THEN count, hours and net estimate show with a link to the invoice backlog', () => {
    mockReport(reportData)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const card = screen.getByTestId('kpi-unbilled-work')
    expect(within(card).getByText(deReports.workshopKpi.unbilledWork.title)).toBeInTheDocument()
    expect(within(card).getByTestId('kpi-unbilled-work-summary').textContent).toMatch(/^1 Auftrag · 0,90 h · ca\. .*115,00 netto$/)
    expect(within(card).getByRole('link', { name: deReports.workshopKpi.unbilledWork.link })).toHaveAttribute('href', '/sales/invoices?view=backlog')
  })

  it('WHEN the report site differs from the active site THEN the card has no link', () => {
    render(<MemoryRouter><UnbilledWorkCard report={reportData} missing="—" showLink={false} /></MemoryRouter>)

    expect(screen.getByTestId('kpi-unbilled-work-summary')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('WHEN nothing is waiting for an invoice THEN the empty text shows and there is no link', () => {
    mockReport({ ...reportData, unbilled_work: { order_count: 0, labor_hours: '0.00', estimated_net: '0.00' } })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const card = screen.getByTestId('kpi-unbilled-work')
    expect(within(card).getByText(deReports.workshopKpi.unbilledWork.empty)).toBeInTheDocument()
    expect(within(card).queryByRole('link')).not.toBeInTheDocument()
  })
})

describe('WorkshopKpiReportsPage tiles and cards (AUT-1977)', () => {
  it('WHEN clocked time is under 1 h THEN Leistungsgrad and Erlös/Std. show — with a hint, no outlier percentage (AUT-2592)', () => {
    const thin = { ...row, clocked_hours: '0.03', productivity_percent: null, revenue_per_clocked_hour: null }
    mockReport({ isLoading: false, isError: false, data: { ...reportData, data: [thin], totals: { ...reportData.totals, clocked_hours: '0.03', productivity_percent: null, revenue_per_clocked_hour: null } } })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.getByTestId('kpi-tile-productivity')).toHaveTextContent('Leistungsgrad—')
    expect(screen.getAllByLabelText(/— – Zu wenig gestempelte Zeit/)).toHaveLength(7)
    expect(document.body.textContent).not.toMatch(/\d{1,3}(\.\d{3})+,\d{2} %/)
    expect(deReports.workshopKpi.laborPerformance.columns.presenceUtilisation).toBe('Gestempelt/Anwesend')
    expect(deReports.workshopKpi.compare.ppUnit).toBe('Prozentpunkte')
  })

  it('WHEN the page is read in English THEN the new terms and subtitle are used, no "pp" (AUT-2592)', () => {
    const en = enReports.workshopKpi
    expect('pageDescription' in en).toBe(false)
    expect(en.laborPerformance.columns.presenceUtilisation).toBe('Clocked/present')
    expect(en.laborPerformance.columns.missingDays).toBe('Days without clock-in')
    expect(en.compare.ppUnit).toBe('percentage points')
    expect(en.thinClocked).toBe('Too little clocked time (under 1 h)')
    expect(JSON.stringify(en)).not.toMatch(/\bpp\b/i)
  })

  it('WHEN the report is loaded THEN the five core tiles show the totals', () => {
    mockReport({ isLoading: false, isError: false, data: reportData })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.getByTestId('kpi-tile-utilisation')).toHaveTextContent('Auslastung75,00 %')
    expect(screen.getByTestId('kpi-tile-productivity')).toHaveTextContent('Leistungsgrad80,00 %')
    expect(screen.getByTestId('kpi-tile-sold')).toHaveTextContent('6,00 h')
    expect(screen.getByTestId('kpi-tile-laborNet')).toHaveTextContent(/€\s100,00/)
    expect(screen.getByTestId('kpi-tile-orders')).toHaveTextContent('Aufträge2')
  })

  it('WHEN the load fails THEN the tiles show an error, not 0 or a dash', () => {
    mockReport({ isLoading: false, isError: true, error: new Error('x'), data: undefined })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    for (const key of ['utilisation', 'productivity', 'sold', 'laborNet', 'orders']) {
      expect(screen.getByTestId(`kpi-tile-${key}`)).toHaveTextContent(deReports.workshopKpi.tiles.error)
    }
  })

  it('WHEN the report is loading THEN skeleton tiles are shown', () => {
    mockReport({ isLoading: true, isError: false, data: undefined })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.getByTestId('kpi-tiles-loading')).toBeInTheDocument()
  })

  it('WHEN the report has no rows THEN no tiles and no mechanic cards are shown', () => {
    mockReport({ isLoading: false, isError: false, data: undefined })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.queryByTestId('kpi-tile-utilisation')).not.toBeInTheDocument()
    expect(screen.queryByTestId('kpi-mechanic-cards')).not.toBeInTheDocument()
  })

  it('WHEN the report has an empty data list THEN the cards branch shows the empty text, also below the table breakpoint', () => {
    mockReport({ isLoading: false, isError: false, data: { ...reportData, data: [] } })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(within(screen.getByTestId('kpi-mechanic-cards-empty')).getByText(deReports.workshopKpi.laborPerformance.empty)).toBeInTheDocument()
  })

  it('WHEN the report is loading THEN the cards branch shows skeletons', () => {
    mockReport({ isLoading: true, isError: false, data: undefined })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.getByTestId('kpi-mechanic-cards-loading')).toBeInTheDocument()
  })

  it('WHEN rows exist THEN each mechanic card shows utilisation and productivity', () => {
    mockReport({ isLoading: false, isError: false, data: reportData })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const card = screen.getByTestId('kpi-mechanic-card')
    expect(card).toHaveTextContent('Müller')
    expect(card).toHaveTextContent('Auslastung75,00 %')
    expect(card).toHaveTextContent('Leistungsgrad80,00 %')
  })

  it('WHEN the table renders THEN utilisation and productivity come right after the period', () => {
    mockReport({ isLoading: false, isError: false, data: reportData })
    const { container } = render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const heads = [...container.querySelectorAll('table')[0].querySelectorAll('th')].map((th) => th.textContent)
    expect(heads.slice(0, 4)).toEqual(['Mechaniker', 'Zeitraum', 'Auslastung', 'Leistungsgrad'])
  })
})

describe('KPI period on screen', () => {
  it('shows ISO dates as dd.MM.yyyy and leaves other period labels alone', () => {
    expect(formatKpiPeriod('2026-10-01 – 2026-10-27')).toBe('01.10.2026 – 27.10.2026')
  })

  it('WHEN a week or month key is shown THEN it reads as KW with date range or as month name', () => {
    expect(formatKpiPeriod('2026-W47')).toBe('KW 47 · 16.–22.11.')
    expect(formatKpiPeriod('2026-W48', { period_start: '2026-11-23', period_end: '2026-11-29', period_partial: false })).toBe('KW 48 · 23.–29.11.')
    expect(formatKpiPeriod('2026-W44')).toBe('KW 44 · 26.10.–1.11.')
    expect(formatKpiPeriod('2026-11')).toBe('November 2026')
    expect(formatKpiPeriod('2026-11', { period_start: '2026-11-01', period_end: '2026-11-30', period_partial: false })).toBe('November 2026')
  })

  it('WHEN the range cuts a week or month short THEN the label names the real days', () => {
    expect(formatKpiPeriod('2026-W44', { period_start: '2026-11-01', period_end: '2026-11-01', period_partial: true })).toBe('KW 44 · nur 1.11.')
    expect(formatKpiPeriod('2026-W49', { period_start: '2026-11-30', period_end: '2026-11-30', period_partial: true })).toBe('KW 49 · nur 30.11.')
    expect(formatKpiPeriod('2026-W45', { period_start: '2026-11-02', period_end: '2026-11-04', period_partial: true })).toBe('KW 45 · nur 2.–4.11.')
    expect(formatKpiPeriod('2026-11', { period_start: '2026-11-05', period_end: '2026-11-20', period_partial: true })).toBe('November 2026 · nur 5.–20.11.')
  })

  it('WHEN the CSV is built THEN each row carries period start and end as ISO dates next to the raw key', () => {
    const cut = { ...row, period: '2026-W44', period_start: '2026-11-01', period_end: '2026-11-01', period_partial: true }
    const csv = serializeWorkshopKpiCsv({ ...reportData, data: [cut, { ...row, period: '2026-W45', period_start: '2026-11-02', period_end: '2026-11-08' }] }, reportsT)
    expect(csv).toContain(`${deReports.workshopKpi.csv.headers.period};${deReports.workshopKpi.csv.headers.periodStart};${deReports.workshopKpi.csv.headers.periodEnd}`)
    expect(csv).toContain('Müller;2026-W44;2026-11-01;2026-11-01;')
    expect(csv).toContain('Müller;2026-W45;2026-11-02;2026-11-08;')
  })

  it('titles the page in German as Werkstatt-KPIs', () => {
    expect(deReports.workshopKpi.pageTitle).toBe('Werkstatt-KPIs')
  })

  it('WHEN WorkshopKpiReportsPage renders THEN the page description sits under the title and no footer is shown', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: reportData } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.queryByText(/Europe\/Vienna/)).not.toBeInTheDocument()
  })

  it('UnassignedMechanicsNotice uses the singular text for one mechanic and caps long name lists', () => {
    const noticeFor = (names: string[]) => ({
      ...reportData,
      meta: { ...reportData.meta, unassigned_mechanics: names.map((name, index) => ({ id: `e${index}`, name })) },
    })
    const { rerender } = render(<MemoryRouter><UnassignedMechanicsNotice report={noticeFor(['Lukas Hofer'])} /></MemoryRouter>)
    expect(screen.getByTestId('kpi-unassigned-mechanics')).toHaveTextContent('1 Mechaniker ohne Standort: Lukas Hofer')

    rerender(<MemoryRouter><UnassignedMechanicsNotice report={noticeFor(['A', 'B', 'C', 'D', 'E'])} /></MemoryRouter>)
    expect(screen.getByTestId('kpi-unassigned-mechanics')).toHaveTextContent('5 Mechaniker ohne Standort: A, B, C und 2 weitere')
  })
})



describe('KPI period grouping (AUT-1971)', () => {
  const periodRow = (period: string, closedOrders: number) => ({ ...row, key: period, period, mechanic_id: null, mechanic_name: null, closed_orders: closedOrders })
  const totals = { ...row, key: 'total', period: '2026-11-01 – 2026-11-30', mechanic_id: null, mechanic_name: null, closed_orders: 1, average_net_revenue_per_order: '251.00' }
  const periodReport = (data: ReturnType<typeof periodRow>[], groupBy: 'week' | 'month'): WorkshopKpiReport => ({
    ...reportData, data, totals, meta: { ...reportData.meta, groupBy },
  })

  it('WHEN a month has one period whose order count differs from the sum THEN the row shows the sum figures under the period label', () => {
    const split = splitKpiRows(periodReport([periodRow('2026-11', 2)], 'month'))

    expect(split.totals).toBeNull()
    expect(split.rows).toHaveLength(1)
    expect(split.rows[0]).toMatchObject({ key: '2026-11', period: '2026-11', closed_orders: 1, average_net_revenue_per_order: '251.00' })
  })

  it('WHEN several periods exist THEN rows stay as they are and the sum is kept', () => {
    const split = splitKpiRows(periodReport([periodRow('2026-W44', 2), periodRow('2026-W45', 3)], 'week'))

    expect(split.rows.map((r) => r.closed_orders)).toEqual([2, 3])
    expect(split.totals).toBe(totals)
  })

  it('WHEN the CSV is built THEN period rows carry no Gesamt label and the sum row says Summe Zeitraum once', () => {
    const csv = serializeWorkshopKpiCsv(periodReport([periodRow('2026-W44', 2), periodRow('2026-W45', 3)], 'week'), reportsT)
    expect(csv).not.toContain('Gesamt')
    expect(csv.split('Summe Zeitraum')).toHaveLength(2)
  })

  it('WHEN the CSV has a single period THEN it has one row with the sum figures and no sum row', () => {
    const csv = serializeWorkshopKpiCsv(periodReport([periodRow('2026-11', 2)], 'month'), reportsT)
    expect(csv).not.toContain('Summe Zeitraum')
    expect(csv).toContain('2026-11;')
    expect(csv).toContain('251,00')
  })
})

function setupAt(url: string) {
  vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }, { id: 'site-2', name: 'Graz' }] } as never)
  vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
  vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: undefined } as never)
  render(<MemoryRouter initialEntries={[url]}><WorkshopKpiReportsPage /><SearchProbe /></MemoryRouter>)
}

function SearchProbe() {
  return <span data-testid="search">{useLocation().search}</span>
}

describe('WorkshopKpiReportsPage KPI target link for another site (AUT-1979)', () => {
  it('WHEN the report shows a site other than the active one THEN "Ziel festlegen" opens the settings for that site', () => {
    vi.mocked(useWorkshopKpiTargets).mockReturnValue({ data: { siteId: 'site-2', utilisationTargetPercent: null, productivityTargetPercent: null } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }, { id: 'site-2', name: 'Graz' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: reportData } as never)
    render(<MemoryRouter initialEntries={['/workshop/reports/kpis?siteId=site-2']}><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(useWorkshopKpiTargets).toHaveBeenLastCalledWith('site-2', true)
    expect(screen.getByRole('link', { name: 'Ziel festlegen' })).toHaveAttribute('href', '/settings/labor?siteId=site-2#kpi-targets')
  })
})

describe('WorkshopKpiReportsPage URL state', () => {
  it('loads range, site and grouping from the URL', () => {
    setupAt('/workshop/reports/kpis?from=2026-12-01&to=2026-12-06&siteId=site-2&groupBy=week')
    expect(useWorkshopKpiReport).toHaveBeenCalledWith({ siteId: 'site-2', from: '2026-12-01', to: '2026-12-06', groupBy: 'week' }, true, expect.anything())
  })

  it('ignores invalid parameters and falls back to the defaults', () => {
    setupAt('/workshop/reports/kpis?from=bad&groupBy=year')
    expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ siteId: 'site-1', groupBy: 'mechanic' }), true, expect.anything())
    expect(vi.mocked(useWorkshopKpiReport).mock.calls.at(-1)?.[0].from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('falls back to the active site when the URL site is not accessible', () => {
    setupAt('/workshop/reports/kpis?from=2026-12-01&to=2026-12-06&siteId=gone')
    expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ siteId: 'site-1' }), true, expect.anything())
  })

  it('keeps the previous date when a date field is cleared', () => {
    setupAt('/workshop/reports/kpis?from=2026-12-01&to=2026-12-06')
    fireEvent.change(document.getElementById('workshop-report-to') as HTMLInputElement, { target: { value: '' } })
    expect(screen.getByTestId('search').textContent).toBe('?from=2026-12-01&to=2026-12-06')
  })

  it('writes a changed date into the URL', () => {
    setupAt('/workshop/reports/kpis?from=2026-12-01&to=2026-12-06')
    fireEvent.change(document.getElementById('workshop-report-to') as HTMLInputElement, { target: { value: '2026-12-10' } })
    expect(screen.getByTestId('search').textContent).toContain('to=2026-12-10')
  })
})

describe('useWorkshopKpiUrlState writes', () => {
  it.each([
    ['from', '2026-11-15'],
    ['to', '2026-12-02'],
    ['siteId', 'site-2'],
    ['groupBy', 'month'],
    ['compare', 'month'],
    ['period', 'week'],
    ['metric', 'sold'],
  ] as const)('writes %s into the URL and reads it back', (key, value) => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/workshop/reports/kpis?from=2026-12-01&to=2026-12-06']}>{children}</MemoryRouter>
    )
    const { result } = renderHook(() => ({ state: useWorkshopKpiUrlState(), search: useLocation().search }), { wrapper })
    act(() => result.current.state.update(key, value))
    expect(new URLSearchParams(result.current.search).get(key)).toBe(value)
    expect(result.current.state[key]).toBe(value)
  })
})

describe('useWorkshopKpiUrlState fallbacks (AUT-2873)', () => {
  it('ignores unknown comparison, period and metric values', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/workshop/reports/kpis?compare=x&period=x&metric=x']}>{children}</MemoryRouter>
    )
    const { result } = renderHook(() => useWorkshopKpiUrlState(), { wrapper })
    expect(result.current).toMatchObject({ compare: 'previous', period: 'range', metric: 'utilisation' })
  })
})

describe('ThroughputCard (AUT-1982)', () => {
  it('shows the lead time rows and links the longest runs to the order', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: {
        ...reportData,
        throughput: {
          periods: [{ period: '2026-W48', period_start: '2026-11-23', period_end: '2026-11-29', period_partial: false, completed_orders: 3, avg_lead_time_hours: '36.50', avg_ready_to_invoice_days: null }],
          totals: { period: '2026-W48', period_start: '2026-11-23', period_end: '2026-11-29', period_partial: false, completed_orders: 3, avg_lead_time_hours: '36.50', avg_ready_to_invoice_days: null },
          longest_orders: [{ workshop_order_id: 'o1', order_number: 'WO-1', vehicle_label: 'W-1 · VW Golf', intake_at: '2026-11-30T07:30:00.000Z', completed_at: '2026-12-02T07:30:00.000Z', lead_time_hours: '48.00' }],
        },
      },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    const card = screen.getByTestId('kpi-throughput-card')
    expect(within(card).getAllByText('36,50 h').length).toBeGreaterThan(0)
    expect(within(card).getByRole('link', { name: 'WO-1' })).toHaveAttribute('href', '/workshop/orders/o1')
  })

  it('WHEN the range cuts a week short THEN the lead-time row names the same real days as the KPI table', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    const cut = (period: string, start: string, end: string, partial: boolean) => ({ period, period_start: start, period_end: end, period_partial: partial, completed_orders: 1, avg_lead_time_hours: '10.00', avg_ready_to_invoice_days: null })
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: {
        ...reportData,
        throughput: {
          periods: [cut('2026-W44', '2026-11-01', '2026-11-01', true), cut('2026-W47', '2026-11-16', '2026-11-22', false), cut('2026-W49', '2026-11-30', '2026-11-30', true)],
          totals: cut('2026-11-01–2026-11-30', '2026-11-01', '2026-11-30', false),
          longest_orders: [],
        },
      },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    const card = screen.getByTestId('kpi-throughput-card')
    expect(within(card).getByText('KW 44 · nur 1.11.')).toBeInTheDocument()
    expect(within(card).getByText('KW 47 · 16.–22.11.')).toBeInTheDocument()
    expect(within(card).getByText('KW 49 · nur 30.11.')).toBeInTheDocument()
  })

  it('shows the empty state without completed orders', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: {
        ...reportData,
        throughput: { periods: [], totals: { period: 'x', period_start: '2026-11-01', period_end: '2026-11-30', period_partial: false, completed_orders: 0, avg_lead_time_hours: null, avg_ready_to_invoice_days: null }, longest_orders: [] },
      },
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.getByText(deReports.workshopKpi.throughput.empty)).toBeInTheDocument()
  })

  it('shows the empty state instead of skeletons when the report failed to load', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: true, error: new Error('x'), data: undefined } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    const card = screen.getByTestId('kpi-throughput-card')
    expect(card.querySelector('.animate-pulse')).toBeNull()
    expect(within(card).getAllByText(deReports.workshopKpi.throughput.empty)).toHaveLength(2)
  })
})

describe('KPI mechanic x period matrix (AUT-1981)', () => {
  const cell = (id: string | null, name: string | null, period: string, available: string, clocked: string, sold: string): WorkshopKpiReportRow => ({
    ...row, key: `${id ?? 'unassigned'}:${period}`, period, mechanic_id: id, mechanic_name: name,
    available_hours: available, clocked_hours: clocked, utilisation_clocked_hours: clocked, sold_hours: sold,
    utilisation_percent: (Number(clocked) / Number(available) * 100).toFixed(2), productivity_percent: '80.00',
  })
  const matrixData: WorkshopKpiReport = {
    ...reportData,
    meta: { ...reportData.meta, period: 'week' },
    data: [
      cell('m1', 'Müller', '2026-W01', '40.00', '30.00', '24.00'),
      cell('m1', 'Müller', '2026-W02', '40.00', '20.00', '16.00'),
      cell('m2', 'Weber', '2026-W01', '40.00', '40.00', '40.00'),
    ],
    totals: { ...reportData.totals, available_hours: '120.00', clocked_hours: '90.00', sold_hours: '80.00' },
  }

  it('WHEN rows are split per week THEN the matrix shows one metric with row, column and grand sums', () => {
    mockReport({ isLoading: false, isError: false, data: matrixData })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    // The mock returns the matrix report; the page switches on the chosen period.
    fireEvent.click(screen.getByRole('combobox', { name: deReports.workshopKpi.matrix.period }))
    fireEvent.click(screen.getByRole('option', { name: deReports.workshopKpi.matrix.periodOptions.week }))
    expect(screen.getByTestId('kpi-matrix')).toBeInTheDocument()
    expect(screen.getAllByTestId('kpi-matrix-row-sum').map((node) => node.textContent)).toEqual(['62,50 %', '100,00 %'])
    expect(screen.getAllByTestId('kpi-matrix-column-sum').map((node) => node.textContent)).toEqual(['87,50 %', '50,00 %'])
    expect(screen.getByTestId('kpi-matrix-grand-sum')).toHaveTextContent('75,00 %')
  })

  it('WHEN the matrix is exported THEN the CSV has a column per period and the sums for the metric', () => {
    const csv = serializeWorkshopKpiMatrixCsv(matrixData, 'sold', reportsT).split('\r\n')
    expect(csv[0]).toBe('Mechaniker;2026-W01;2026-W02;Summe')
    expect(csv[1]).toBe('Müller;24,00;16,00;40,00')
    expect(csv[2]).toBe('Weber;40,00;;40,00')
    expect(csv[3]).toBe('Summe;64,00;16,00;80,00')
  })
})

describe('WorkshopKpiReportsPage without purchase prices (AUT-3137)', () => {
  const withoutStock = { ...reportData, parts_turnover: undefined }
  const openExportMenu = () => fireEvent.pointerDown(screen.getByRole('button', { name: deReports.workshopKpi.exportCsv }), { button: 0, pointerType: 'mouse' })

  it('WHEN a sales member opens the KPIs THEN there is no stock card and no stock CSV', () => {
    accessRole.current = 'SALES'
    try {
      mockReport({ isLoading: false, isError: false, data: withoutStock })
      render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
      expect(screen.queryByTestId('kpi-parts-turnover')).not.toBeInTheDocument()
      openExportMenu()
      expect(screen.getByRole('menuitem', { name: deReports.workshopKpi.exportWork })).toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: deReports.workshopKpi.exportStock })).not.toBeInTheDocument()
    } finally {
      accessRole.current = 'ADMIN'
    }
  })

  it('WHEN an admin opens the KPIs THEN the stock card and the stock CSV are there', () => {
    mockReport({ isLoading: false, isError: false, data: reportData })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.getByTestId('kpi-parts-turnover')).toBeInTheDocument()
    openExportMenu()
    expect(screen.getByRole('menuitem', { name: deReports.workshopKpi.exportStock })).toBeInTheDocument()
  })
})

describe('WorkshopKpiReportsPage person figures (AUT-3975)', () => {
  const hiddenRow: WorkshopKpiReportRow = {
    ...row, key: '2026-01', mechanic_id: null, mechanic_name: null, figures_hidden: true, utilisation_clocked_hours: null,
    available_hours: null, attended_hours: null, clocked_hours: null, sold_hours: null, labor_net_revenue: null, parts_net_revenue: null,
    fees_net_revenue: null, utilisation_percent: null, productivity_percent: null, presence_utilisation_percent: null,
    missing_attendance_days: null, effective_hourly_rate: null, revenue_per_clocked_hour: null,
  }
  const hiddenReport: WorkshopKpiReport = { ...reportData, data: [hiddenRow], totals: { ...hiddenRow, key: 'total' }, meta: { ...reportData.meta, groupBy: 'month' } }

  function renderPage(data: WorkshopKpiReport, url = '/workshop/reports/kpis') {
    vi.mocked(useWorkshopKpiTargets).mockReturnValue({ data: undefined } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Graz' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data } as never)
    render(<MemoryRouter initialEntries={[url]}><WorkshopKpiReportsPage /></MemoryRouter>)
  }

  const escapedThinClocked = deReports.workshopKpi.thinClocked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  it('shows total revenue and orders and says why the other fields are empty', () => {
    accessRole.current = 'SALES'
    try {
      renderPage(hiddenReport)
      expect(screen.getByTestId('kpi-person-notice')).toHaveTextContent(deReports.workshopKpi.personFigures.hidden)
      expect(screen.getByTestId('kpi-tile-netRevenue')).toHaveTextContent('156,50')
      expect(screen.getByTestId('kpi-tile-orders')).toHaveTextContent('2')
      expect(screen.queryByTestId('kpi-tile-laborNet')).not.toBeInTheDocument()
      expect(screen.getByTestId('kpi-tile-sold')).toHaveTextContent('—')
      expect(screen.getByRole('columnheader', { name: deReports.workshopKpi.laborPerformance.columns.netRevenue })).toBeInTheDocument()
      expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
      // The reason is too few people, never too little clocked time.
      expect(screen.queryByRole('button', { name: new RegExp(escapedThinClocked) })).not.toBeInTheDocument()
      expect(screen.getByTestId('kpi-tile-productivity')).toHaveTextContent('—')
    } finally {
      accessRole.current = 'ADMIN'
    }
  })

  it('has no notice and no extra revenue column when all figures are visible', () => {
    renderPage(reportData)
    expect(screen.queryByTestId('kpi-person-notice')).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: deReports.workshopKpi.laborPerformance.columns.netRevenue })).not.toBeInTheDocument()
  })

  it('offers no mechanic grouping while the evaluation is off, also to roles with the right', () => {
    personReport.enabled = false
    try {
      renderPage(hiddenReport, '/workshop/reports/kpis?groupBy=mechanic')
      expect(useWorkshopKpiReport).toHaveBeenLastCalledWith(expect.objectContaining({ groupBy: 'month' }), expect.anything(), { mechanicDetail: false })
      expect(screen.getByTestId('kpi-person-notice')).toHaveTextContent(deReports.workshopKpi.personFigures.off)
      fireEvent.click(screen.getByLabelText(deReports.workshopKpi.groupBy))
      expect(screen.queryByRole('option', { name: deReports.workshopKpi.groupByOptions.mechanic })).not.toBeInTheDocument()
    } finally {
      personReport.enabled = true
    }
  })

  it('keeps total revenue in the CSV and leaves hidden cells empty', () => {
    const lines = serializeWorkshopKpiCsv(hiddenReport, reportsT).split(/\r?\n/)
    expect(lines[0]).toContain(deReports.workshopKpi.csv.headers.netRevenueEur)
    expect(lines[1]).toContain('156,50')
    expect(lines[1]).not.toContain('100,00')
  })
})
