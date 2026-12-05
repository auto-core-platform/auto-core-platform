import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LaborPackagesSection } from './LaborPackagesSection'

const state = vi.hoisted(() => ({
  items: [] as unknown[],
  create: vi.fn(),
}))

vi.mock('@/api/labor-packages', () => ({
  useLaborPackages: () => ({ data: { pages: [{ items: state.items }] }, isLoading: false, hasNextPage: false }),
  useUpdateLaborPackage: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAddLaborPackageVersion: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateLaborPackage: () => ({ mutateAsync: state.create, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const renderSection = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LaborPackagesSection />
    </QueryClientProvider>,
  )

afterEach(() => {
  cleanup()
  state.items = []
  state.create.mockReset()
})

describe('LaborPackagesSection', () => {
  it('shows the empty state', () => {
    renderSection()
    expect(screen.getByTestId('labor-packages-empty').textContent).toBe('Noch keine Arbeitspakete')
  })

  it('lists packages with latest version', () => {
    state.items = [
      { id: 'p1', code: 'SVC', name: 'Service', is_active: true, versions: [{ id: 'v1', version: 2, valid_from: '2026-01-01', fixed_price_net: '99.00', items: [] }] },
    ]
    renderSection()
    expect(screen.getByTestId('labor-package-SVC').textContent).toContain('SVC')
  })

  it('blocks saving an incomplete package and does not call the API', async () => {
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'Paket anlegen' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Speichern' }))
    expect(await screen.findByText('Code und Name angeben')).toBeTruthy()
    expect(state.create).not.toHaveBeenCalled()
  })
})
