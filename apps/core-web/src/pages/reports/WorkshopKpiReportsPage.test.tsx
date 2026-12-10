import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useMySites } from '@/api/sites'
import { useAuthSession } from '@/api/auth-session'
import { useWorkshopKpiReport, type WorkshopKpiReport, type WorkshopKpiReportRow } from '@/api/workshop-kpi-reports'
import { i18n } from '@/lib/i18n'
import deReports from '../../../../../locales/de/reports.json'
import WorkshopKpiReportsPage, { serializeWorkshopKpiCsv } from './WorkshopKpiReportsPage'
import { formatKpiPeriod } from './workshop-kpi-format'

vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/workshop-kpi-reports', () => ({ useWorkshopKpiReport: vi.fn() }))

const reportsT = i18n.getFixedT('de', 'reports')

const row: WorkshopKpiReportRow = {
  key: 'm1', period: '2026-01', mechanic_id: 'm1', mechanic_name: 'Müller', mechanic_inactive: false,
  available_hours: '10.00', clocked_hours: '7.50', sold_hours: '6.00', labor_net_revenue: '100.00', parts_net_revenue: '25.50',
  utilisation_percent: '75.00', productivity_percent: '80.00', closed_orders: 2,
  average_net_revenue_per_order: '125.50', open_labor_entry_count: 0,
}

const reportData: WorkshopKpiReport = {
  data: [row],
  totals: { ...row, key: 'total', mechanic_id: null, mechanic_name: null, mechanic_inactive: false },
  meta: { from: '2026-01-01', to: '2026-01-31', effective_to: '2026-01-31', timezone: 'Europe/Vienna', groupBy: 'mechanic', unassigned_mechanic_count: 0 },
  parts_turnover: {
    issued_cost: '40.00', average_stock_value: '200.00', turnover: '0.20',
    unvalued_stock_item_count: 0,
    slow_movers: [{ catalog_item_id: 'part-1', sku: 'FILTER-1', name: 'Filter; Öl', quantity_on_hand: '2.000', stock_value: '40.00', days_since_last_issue: 120 }],
  },
}

describe('WorkshopKpiReportsPage', () => {
  it('renders empty data without errors', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: undefined } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.getByText(deReports.workshopKpi.laborPerformance.empty)).toBeInTheDocument()
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ siteId: 'site-1', groupBy: 'mechanic' }))
  })

  it('formats displayed percentages in German and exports matching decimal-point values', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: reportData,
    } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    expect(screen.getAllByText('75,00 %')).toHaveLength(2)
    expect(serializeWorkshopKpiCsv(reportData, reportsT)).toContain('10.00;7.50;6.00;100.00;25.50;75.00;80.00')
  })

  it.each([
    ['the range ends today', { effective_to: '2026-01-31' }],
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
    expect(serializeWorkshopKpiCsv({ ...reportData, data: [big] }, reportsT)).toContain('23500.00;1234567.80')
  })

  it('exports parts turnover and slow movers with the work performance rows', () => {
    const csv = serializeWorkshopKpiCsv(reportData, reportsT)

    expect(csv).toContain('40.00;200.00;0.20;0')
    expect(csv).toContain('FILTER-1;"Filter; Öl";2.000;40.00;120')
  })
})

describe('WorkshopKpiReportsPage states (AUT-659)', () => {
  function mockReport(result: Record<string, unknown>) {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue(result as never)
  }

  // Regression: the loading state was a text row inside a raw table.
  it('WHEN the KPI report is loading THEN skeleton rows are shown instead of the loading text', async () => {
    mockReport({ isLoading: true, isError: false, data: undefined })
    const { container } = render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(await screen.findByRole('status')).toBeInTheDocument()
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
    expect(tables).toHaveLength(2)
    for (const table of tables) expect(table.closest('[role="region"]')).not.toBeNull()
    expect(within(regions[0]).getByText('Müller')).toBeInTheDocument()
    expect(within(regions[1]).getByText(/FILTER-1/)).toBeInTheDocument()
  })

  it('WHEN a row belongs to an inactive mechanic THEN the inaktiv badge is shown only on that row', () => {
    const inactiveRow = { ...row, key: 'm2', mechanic_id: 'm2', mechanic_name: 'Alfred Ausgeschieden', mechanic_inactive: true }
    mockReport({ isLoading: false, isError: false, data: { ...reportData, data: [row, inactiveRow] } })
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    const badges = screen.getAllByText(deReports.workshopKpi.inactive)
    expect(badges).toHaveLength(1)
    expect(badges[0].closest('td')).toHaveTextContent('Alfred Ausgeschieden')
  })
})

describe('KPI period on screen', () => {
  it('shows ISO dates as dd.MM.yyyy and leaves other period labels alone', () => {
    expect(formatKpiPeriod('2026-10-01 – 2026-10-27')).toBe('01.10.2026 – 27.10.2026')
    expect(formatKpiPeriod('2026-01')).toBe('2026-01')
  })

  it('titles the page in German as Werkstatt-KPIs', () => {
    expect(deReports.workshopKpi.pageTitle).toBe('Werkstatt-KPIs')
  })

  it('WHEN WorkshopKpiReportsPage renders THEN no subtitle sits under the page title and KPI footnote is compact', () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: reportData } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)

    expect(screen.queryByText(deReports.workshopKpi.pageDescription)).not.toBeInTheDocument()
    expect(screen.getByText('Zeitzone: Europe/Vienna · 0 ohne Standort')).toBeInTheDocument()
  })
})



describe('KPI period grouping labels (AUT-1971)', () => {
  const weekRows = ['2026-W44', '2026-W45'].map((period, index) => ({ ...row, key: period, period, mechanic_id: null, mechanic_name: null, mechanic_inactive: false, sold_hours: String(index) }))
  const totals = { ...row, key: 'total', period: '2026-11-01 – 2026-11-30', mechanic_id: null, mechanic_name: null, mechanic_inactive: false }
  const weekReport = (data: typeof weekRows, groupBy: 'week' | 'month' = 'week'): WorkshopKpiReport => ({
    ...reportData, data, totals, meta: { ...reportData.meta, groupBy },
  })

  function renderReport(data: WorkshopKpiReport) {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data } as never)
    render(<MemoryRouter><WorkshopKpiReportsPage /></MemoryRouter>)
    return screen.getAllByRole('table')[0]
  }

  it('WHEN grouped by week THEN rows are labelled by period and only the tfoot sum says Summe Zeitraum', () => {
    const table = renderReport(weekReport(weekRows))

    expect(within(table).queryByText('Gesamt')).not.toBeInTheDocument()
    expect(within(table).queryByRole('columnheader', { name: 'Mechaniker' })).not.toBeInTheDocument()
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(within(table).getByText('2026-W44')).toBeInTheDocument()
    const footer = table.querySelector('tfoot') as HTMLElement
    expect(within(footer).getByRole('rowheader')).toHaveTextContent('Summe Zeitraum · 01.11.2026 – 30.11.2026')
  })

  it('WHEN grouped by month with a single period THEN the sum is not repeated', () => {
    const table = renderReport(weekReport(weekRows.slice(0, 1), 'month'))

    expect(table.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(table.querySelector('tfoot')).toBeNull()
  })

  it('WHEN grouped by mechanic THEN the sum sits in a tfoot labelled Summe Zeitraum', () => {
    const table = renderReport(reportData)

    expect(within(table.querySelector('tfoot') as HTMLElement).getByRole('rowheader')).toHaveTextContent('Summe Zeitraum')
    expect(within(table).queryByText('Gesamt')).not.toBeInTheDocument()
  })

  it('WHEN the CSV is built THEN period rows carry no Gesamt label and the sum row says Summe Zeitraum once', () => {
    const csv = serializeWorkshopKpiCsv(weekReport(weekRows), reportsT)
    expect(csv).not.toContain('Gesamt')
    expect(csv.split('Summe Zeitraum')).toHaveLength(2)
    expect(serializeWorkshopKpiCsv(weekReport(weekRows.slice(0, 1), 'month'), reportsT)).not.toContain('Summe Zeitraum')
  })
})
