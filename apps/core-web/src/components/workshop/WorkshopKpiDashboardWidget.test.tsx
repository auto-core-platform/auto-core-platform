import { registerGermanUiForTests } from '@/test/german-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { accessForRole } from '@/access/test-access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useWorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { WorkshopKpiDashboardWidget } from './WorkshopKpiDashboardWidget'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))
vi.mock('@/api/workshop-kpi-reports', () => ({ useWorkshopKpiReport: vi.fn() }))

registerGermanUiForTests()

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
      ['mid-month', new Date(2026, 11, 6, 8), ['2026-12-01', '2026-12-06'], ['2026-11-01', '2026-11-06']],
      ['31.03. caps at the end of February', new Date(2027, 2, 31, 8), ['2027-03-01', '2027-03-31'], ['2027-02-01', '2027-02-28']],
    ])('%s: current month to today, previous month to the same day', (_name, now, current, previous) => {
      vi.useFakeTimers({ now, toFake: ['Date'] })

      render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

      expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ from: current[0], to: current[1] }), true, { cardTimeout: true })
      expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ from: previous[0], to: previous[1] }), true, { cardTimeout: true })
    })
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
})
