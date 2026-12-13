import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LaborPackagesSection } from './LaborPackagesSection'

const state = vi.hoisted(() => ({
  items: [] as unknown[],
  create: vi.fn(),
}))

const access = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(access.role as never) }
})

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
  access.role = 'ADMIN'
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

describe('LaborPackagesSection columns and filter', () => {
  const item = (type: string) => ({ id: 'i', type, quantity: '1' })
  const pkg = (code: string, version: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    id: code, code, name: code, is_active: true, versions: [{ id: `v-${code}`, version: 1, items: [item('LABOR'), item('PART')], ...version }], ...extra,
  })

  it('shows price, validity, item count and brand per package', () => {
    state.items = [
      pkg('FIX', { valid_from: '2020-01-01', valid_to: null, fixed_price_net: '99.00', fit_make: 'Cupra' }),
      pkg('CALC', { valid_from: '2020-01-01', valid_to: '2020-12-31', fixed_price_net: null }),
    ]
    renderSection()
    const fix = screen.getByTestId('labor-package-meta-FIX').textContent ?? ''
    expect(fix).toContain('Festpreis')
    expect(fix).toContain('01.01.2020 – offen')
    expect(fix).toContain('2 Positionen')
    expect(fix).toContain('Cupra')
    const calc = screen.getByTestId('labor-package-meta-CALC').textContent ?? ''
    expect(calc).toContain('Preis berechnet')
    expect(calc).toContain('01.01.2020 – 31.12.2020')
    expect(calc).toContain('Alle Marken')
  })

  it('filters to currently valid packages and shows an empty state', () => {
    state.items = [
      pkg('NOW', { valid_from: '2020-01-01', valid_to: null }),
      pkg('OLD', { valid_from: '2020-01-01', valid_to: '2020-12-31' }),
    ]
    renderSection()
    fireEvent.click(screen.getByTestId('labor-packages-filter-current'))
    expect(screen.getByTestId('labor-package-NOW')).toBeTruthy()
    expect(screen.queryByTestId('labor-package-OLD')).toBeNull()
  })

  it('shows the filtered empty state when nothing is currently valid', () => {
    state.items = [pkg('OLD', { valid_from: '2020-01-01', valid_to: '2020-12-31' })]
    renderSection()
    fireEvent.click(screen.getByTestId('labor-packages-filter-current'))
    expect(screen.getByTestId('labor-packages-empty').textContent).toBe('Keine aktuell gültigen Pakete')
  })
})

describe('LaborPackagesSection permissions', () => {
  it('WHEN the member lacks labor.operation.manage THEN no create button is rendered', () => {
    access.role = 'ACCOUNTING'
    renderSection()
    expect(screen.queryByRole('button', { name: 'Paket anlegen' })).not.toBeInTheDocument()
  })
})
