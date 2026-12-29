import { registerGermanUiForTests } from '@/test/german-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toAccess } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useWorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { useWorkshopKpiTargets } from '@/api/workshop-kpi-targets'
import { WorkshopKpiDashboardWidget } from './WorkshopKpiDashboardWidget'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))
vi.mock('@/api/workshop-kpi-reports', () => ({ useWorkshopKpiReport: vi.fn() }))
vi.mock('@/api/workshop-kpi-targets', () => ({ useWorkshopKpiTargets: vi.fn() }))

registerGermanUiForTests()

beforeEach(() => {
  vi.mocked(useWorkshopKpiTargets).mockReturnValue({ data: undefined } as never)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('WorkshopKpiDashboardWidget', () => {
  it('renders a safe empty state when there are no report rows', () => {
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, data: undefined } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(screen.getByText('Noch keine Werkstattdaten für diesen Monat.')).toBeInTheDocument()
    expect(screen.getByText('Zum Werkstatt-Bericht')).toBeInTheDocument()
  })

  it('does not request or show workshop KPIs for roles without report access', () => {
    vi.mocked(useAccess).mockReturnValue(accessForRole('TECH'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, data: undefined } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(screen.queryAllByText('Workshop diesen Monat')).toHaveLength(0)
    expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.anything(), false, { cardTimeout: true })
  })

  it('shows an error with retry, not the empty text, when loading fails', async () => {
    const refetch = vi.fn()
    const previousRefetch = vi.fn()
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useWorkshopKpiReport)
      .mockReturnValueOnce({ isLoading: false, isError: true, data: undefined, refetch } as never)
      .mockReturnValueOnce({ isLoading: false, isError: false, data: undefined, refetch: previousRefetch } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(await screen.findByText('Konnte nicht geladen werden')).toBeInTheDocument()
    expect(screen.queryByText('Noch keine Werkstattdaten für diesen Monat.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(previousRefetch).not.toHaveBeenCalled()
  })

  it('shows the empty text without retry when the report has no data', () => {
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: undefined } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(screen.getByText('Noch keine Werkstattdaten für diesen Monat.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
  })
  describe('month ranges', () => {
    beforeEach(() => {
      vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
      vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
      vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
      vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: undefined } as never)
    })

    it.each([
      ['mid-month', new Date(2026, 11, 6, 8), ['2026-12-01', '2026-12-05'], ['2026-11-01', '2026-11-05']],
      ['early morning counts like yesterday evening', new Date(2026, 11, 9, 4, 30), ['2026-12-01', '2026-12-08'], ['2026-11-01', '2026-11-08']],
      ['1st of the month has no completed day: today only', new Date(2026, 11, 1, 10), ['2026-12-01', '2026-12-01'], ['2026-11-01', '2026-11-01']],
      ['31.03. caps at the end of February', new Date(2027, 2, 31, 8), ['2027-03-01', '2027-03-30'], ['2027-02-01', '2027-02-28']],
    ])('%s: current month to yesterday, previous month to the same day', (_name, now, current, previous) => {
      vi.useFakeTimers({ now, toFake: ['Date'] })

      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

      expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ from: current[0], to: current[1] }), true, { cardTimeout: true })
      expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ from: previous[0], to: previous[1] }), true, { cardTimeout: true })
    })
  })

  it('WHEN it is the 1st THEN the card labels the cutoff time of the running day', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 1, 10), toFake: ['Date'] })
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({
      isLoading: false, isError: false,
      data: { totals: { utilisation_percent: '80', productivity_percent: '90' }, meta: { effective_at: '2026-12-01T10:00' } },
    } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(screen.getByTestId('kpi-as-of')).toHaveTextContent('Stand: heute, 10:00')
  })

  it('WHEN only the previous month fails THEN a hint with a retry for just that query is shown', () => {
    const refetch = vi.fn()
    const previousRefetch = vi.fn()
    const totals = { utilisation_percent: '80', productivity_percent: '90' }
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useWorkshopKpiReport)
      .mockReturnValue({ isLoading: false, isError: false, data: { totals }, refetch } as never)
      .mockReturnValueOnce({ isLoading: false, isError: false, data: { totals }, refetch } as never)
      .mockReturnValueOnce({ isLoading: false, isError: true, data: undefined, refetch: previousRefetch } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(screen.getByText('Vormonat konnte nicht geladen werden')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(previousRefetch).toHaveBeenCalledTimes(1)
    expect(refetch).not.toHaveBeenCalled()
  })

  describe('KPI targets (AUT-1979)', () => {
    const data = { totals: { utilisation_percent: '44.12', productivity_percent: '110.00', labor_net_revenue: '1', sold_hours: '1', closed_orders: 1 } }
    const mockData = () => {
      vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
      vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
      vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
      vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data } as never)
    }

    it('WHEN targets are set THEN values under target are marked with text and met values say so', () => {
      mockData()
      vi.mocked(useWorkshopKpiTargets).mockReturnValue({ data: { siteId: 'site-1', utilisationTargetPercent: '85.00', productivityTargetPercent: '100.00' } } as never)
      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)
      expect(screen.getByTestId('kpi-target-utilisation')).toHaveAttribute('data-state', 'below')
      expect(screen.getByTestId('kpi-target-utilisation')).toHaveTextContent('Unter Ziel · −40,9 Prozentpunkte')
      expect(screen.getByTestId('kpi-target-productivity')).toHaveAttribute('data-state', 'met')
      expect(screen.queryByTestId('kpi-target-missing')).not.toBeInTheDocument()
    })

    it('WHEN no target is set THEN there is no traffic light, only the note with the link to the setting', () => {
      mockData()
      vi.mocked(useWorkshopKpiTargets).mockReturnValue({ data: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } } as never)
      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)
      expect(screen.queryByTestId('kpi-target-utilisation')).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Ziel festlegen' })).toHaveAttribute('href', '/settings/labor?siteId=site-1#kpi-targets')
    })
  })

  it('WHEN figures are hidden THEN total revenue and orders stay and the card says why (AUT-3975)', () => {
    const totals = { figures_hidden: true, utilisation_percent: null, productivity_percent: null, sold_hours: null, labor_net_revenue: null, net_revenue: '4321.00', closed_orders: 7 }
    vi.mocked(useAccess).mockReturnValue(accessForRole('SALES'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Graz' }] } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: { totals } } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(screen.getByTestId('kpi-card-hidden')).toHaveTextContent('Ausgeblendet: weniger als 3 Personen.')
    expect(screen.getByRole('link', { name: '7' })).toBeInTheDocument()
    expect(screen.queryByText('Arbeit netto')).not.toBeInTheDocument()
    expect(screen.queryByTestId('kpi-next-step')).not.toBeInTheDocument()
  })

  describe('absolute figures (AUT-2240)', () => {
    const current = { totals: { utilisation_percent: '15.37', productivity_percent: '108.58', labor_net_revenue: '11801.60', sold_hours: '92.20', closed_orders: 8 } }
    const previousData = { totals: { utilisation_percent: '83.1', productivity_percent: '102.5', labor_net_revenue: '58342.40', sold_hours: '455.80', closed_orders: 27 } }
    const mockData = (access: ReturnType<typeof accessForRole>) => {
      vi.mocked(useAccess).mockReturnValue(access)
      vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
      vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
      vi.mocked(useWorkshopKpiReport)
        .mockReturnValueOnce({ isLoading: false, isError: false, data: current } as never)
        .mockReturnValueOnce({ isLoading: false, isError: false, data: previousData } as never)
    }

    it('WHEN the role may read revenue THEN labour revenue, billed hours and orders show with the previous month', () => {
      vi.useFakeTimers({ now: new Date(2026, 11, 6, 8), toFake: ['Date'] })
      mockData(accessForRole('ADMIN'))

      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

      expect(screen.getByText('Arbeit netto')).toBeInTheDocument()
      expect(screen.getByText(/11\.801,60/)).toBeInTheDocument()
      expect(screen.getByText(/58\.342,40/)).toBeInTheDocument()
      expect(screen.getByText('Fakturierte Stunden')).toBeInTheDocument()
      expect(screen.getByText(/92,2 h/)).toBeInTheDocument()
      expect(screen.getByText('Abgerechnete Aufträge')).toBeInTheDocument()
      expect(screen.getByText('8')).toBeInTheDocument()
      expect(screen.getByText('vs. 27')).toBeInTheDocument()
      expect(screen.getAllByText(/Vormonat 1\.–5\./)).toHaveLength(1)
      expect(screen.getByTestId('kpi-as-of')).toHaveTextContent('Stand: bis gestern (05.12.) · Vergleich: Vormonat 1.–5.')
    })

    it('WHEN the role may read KPIs but not revenue THEN no amounts are shown', () => {
      mockData(toAccess({ permissions: ['report.workshop_kpi.read'], uiProfile: 'STANDARD', permissionsVersion: 'test' }))

      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

      expect(screen.queryByText('Arbeit netto')).not.toBeInTheDocument()
      expect(screen.queryByText(/11\.801,60/)).not.toBeInTheDocument()
      expect(screen.getByText('Fakturierte Stunden')).toBeInTheDocument()
    })
  })

  describe('empty KPIs and next step (AUT-2455)', () => {
    const empty = { totals: { utilisation_percent: '0.00', productivity_percent: null, labor_net_revenue: '0', sold_hours: '0', closed_orders: 0 } }
    const filled = { totals: { utilisation_percent: '80', productivity_percent: '90', labor_net_revenue: '1', sold_hours: '1', closed_orders: 1 } }
    const mockData = (access: ReturnType<typeof accessForRole>, data: unknown) => {
      vi.mocked(useAccess).mockReturnValue(access)
      vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
      vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
      vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data } as never)
    }

    it('WHEN Leistungsgrad is empty THEN one link to time tracking shows', () => {
      mockData(accessForRole('ADMIN'), empty)
      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)
      expect(screen.getAllByTestId('kpi-next-step')).toHaveLength(1)
      expect(screen.getByRole('link', { name: 'Zeit erfassen' })).toHaveAttribute('href', '/hr/clock')
    })

    it('WHEN only Auslastung is empty THEN the link goes to the planner', () => {
      mockData(accessForRole('ADMIN'), { totals: { ...filled.totals, utilisation_percent: '0' } })
      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)
      expect(screen.getByRole('link', { name: 'Zum Planer' })).toHaveAttribute('href', '/workshop/planner')
    })

    it('WHEN KPIs have values THEN no next-step link shows', () => {
      mockData(accessForRole('ADMIN'), filled)
      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)
      expect(screen.queryByTestId('kpi-next-step')).not.toBeInTheDocument()
    })

    it('WHEN the role cannot open the target THEN no next-step link shows', () => {
      mockData(toAccess({ permissions: ['report.workshop_kpi.read'], uiProfile: 'STANDARD', permissionsVersion: 'test' }), empty)
      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)
      expect(screen.queryByTestId('kpi-next-step')).not.toBeInTheDocument()
    })
  })
})
