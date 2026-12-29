import { registerGermanUiForTests } from '@/test/german-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { accessForRole } from '@/access/test-access'
import { useAccess } from '@/access/use-access'
import { useUpdateWorkshopKpiPersonReport, useWorkshopKpiPersonReport } from '@/api/workshop-kpi-person-report'
import { WorkshopKpiPersonReportCard } from './WorkshopKpiPersonReportCard'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))
vi.mock('@/api/workshop-kpi-person-report', () => ({ useWorkshopKpiPersonReport: vi.fn(), useUpdateWorkshopKpiPersonReport: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

registerGermanUiForTests()

const mutateAsync = vi.fn()
const off = { enabled: false, basis: null, enabled_at: null, enabled_by_name: null, countries: ['AT'] }

function mockSetting(data: object) {
  vi.mocked(useWorkshopKpiPersonReport).mockReturnValue({ isPending: false, isError: false, data } as never)
}

beforeEach(() => {
  mutateAsync.mockReset().mockResolvedValue({})
  vi.mocked(useAccess).mockReturnValue(accessForRole('OWNER'))
  vi.mocked(useUpdateWorkshopKpiPersonReport).mockReturnValue({ mutateAsync, isPending: false } as never)
  mockSetting(off)
})

afterEach(cleanup)

describe('WorkshopKpiPersonReportCard (AUT-3975)', () => {
  it('turns on only after a basis is chosen, with the Austrian hint', async () => {
    render(<WorkshopKpiPersonReportCard />)
    expect(screen.getByTestId('kpi-person-report-hint')).toHaveTextContent('§§ 96, 96a ArbVG')
    expect(screen.getByTestId('kpi-person-report-hint')).not.toHaveTextContent('BetrVG')
    const button = screen.getByRole('button', { name: 'Einschalten' })
    expect(button).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Grundlage wählen.')
    fireEvent.click(screen.getByLabelText('Betriebsvereinbarung vorhanden'))
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    fireEvent.click(button)
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ enabled: true, basis: 'WORKS_AGREEMENT' }))
  })

  it('shows the German hint for a German company', () => {
    mockSetting({ ...off, countries: ['DE'] })
    render(<WorkshopKpiPersonReportCard />)
    expect(screen.getByTestId('kpi-person-report-hint')).toHaveTextContent('§ 87 Abs. 1 Nr. 6 BetrVG')
    expect(screen.getByTestId('kpi-person-report-hint')).not.toHaveTextContent('ArbVG')
  })

  it('names who confirmed and turns off at once', async () => {
    mockSetting({ ...off, enabled: true, basis: 'NO_WORKS_COUNCIL_CONSENT', enabled_at: '2026-01-05T10:00:00.000Z', enabled_by_name: 'Eva Gruber' })
    render(<WorkshopKpiPersonReportCard />)
    expect(screen.getByTestId('kpi-person-report-state')).toHaveTextContent('Bestätigt von Eva Gruber am')
    expect(screen.getByTestId('kpi-person-report-state')).toHaveTextContent('Kein Betriebsrat, Beschäftigte informiert und einverstanden')
    fireEvent.click(screen.getByRole('button', { name: 'Ausschalten' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ enabled: false }))
  })

  it('shows the load error without a form', () => {
    vi.mocked(useWorkshopKpiPersonReport).mockReturnValue({ isPending: false, isError: true, error: new Error('x') } as never)
    render(<WorkshopKpiPersonReportCard />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('is not shown to an admin', () => {
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    render(<WorkshopKpiPersonReportCard />)
    expect(screen.queryByTestId('kpi-person-report-card')).not.toBeInTheDocument()
  })
})
