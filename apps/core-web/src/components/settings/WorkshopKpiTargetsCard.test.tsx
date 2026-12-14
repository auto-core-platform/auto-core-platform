import { registerGermanUiForTests } from '@/test/german-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { accessForRole } from '@/access/test-access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useUpdateWorkshopKpiTargets, useWorkshopKpiTargets } from '@/api/workshop-kpi-targets'
import { WorkshopKpiTargetsCard } from './WorkshopKpiTargetsCard'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))
vi.mock('@/api/workshop-kpi-targets', () => ({ useWorkshopKpiTargets: vi.fn(), useUpdateWorkshopKpiTargets: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

registerGermanUiForTests()

const mutateAsync = vi.fn()

beforeEach(() => {
  mutateAsync.mockReset().mockResolvedValue({})
  vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
  vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
  vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
  vi.mocked(useWorkshopKpiTargets).mockReturnValue({
    isLoading: false,
    isError: false,
    data: { siteId: 'site-1', utilisationTargetPercent: '85.00', productivityTargetPercent: null },
  } as never)
  vi.mocked(useUpdateWorkshopKpiTargets).mockReturnValue({ mutateAsync, isPending: false } as never)
})

afterEach(cleanup)

describe('WorkshopKpiTargetsCard (AUT-1979)', () => {
  it('loads the saved targets and saves changed and cleared values', async () => {
    render(<WorkshopKpiTargetsCard />)
    const utilisation = screen.getByLabelText('Ziel Auslastung (%)')
    const productivity = screen.getByLabelText('Ziel Leistungsgrad (%)')
    expect(utilisation).toHaveValue('85')
    expect(productivity).toHaveValue('')
    fireEvent.change(utilisation, { target: { value: '' } })
    fireEvent.change(productivity, { target: { value: '100,5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ utilisationTargetPercent: null, productivityTargetPercent: 100.5 }))
  })

  it('shows a field error and does not save an out-of-range value', () => {
    render(<WorkshopKpiTargetsCard />)
    fireEvent.change(screen.getByLabelText('Ziel Auslastung (%)'), { target: { value: '500' } })
    expect(screen.getByText('Zahl von 1 bis 200 eingeben.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('shows the load error instead of an empty form', () => {
    vi.mocked(useWorkshopKpiTargets).mockReturnValue({ isLoading: false, isError: true, error: new Error('x'), data: undefined } as never)
    render(<WorkshopKpiTargetsCard />)
    expect(screen.getByTestId('kpi-targets-load-failed')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument()
  })

  it.each(['SALES', 'TECH'] as const)('is not shown to %s', (role) => {
    vi.mocked(useAccess).mockReturnValue(accessForRole(role))
    render(<WorkshopKpiTargetsCard />)
    expect(screen.queryByTestId('kpi-targets-card')).not.toBeInTheDocument()
  })
})
