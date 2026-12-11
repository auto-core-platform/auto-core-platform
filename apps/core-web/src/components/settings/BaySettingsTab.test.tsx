import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useBays } from '@/api/bays'
import deSettings from '../../../../../locales/de/settings.json'
import { BaySettingsTab } from './BaySettingsTab'

const access = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(access.role as never) }
})

vi.mock('@/api/bays', () => ({
  useBays: vi.fn(() => ({
    data: {
      data: [],
      meta: { total: 0, page: 1, limit: 100, totalPages: 1 },
    },
    isLoading: false,
  })),
  useCreateBay: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateBay: () => ({ mutateAsync: vi.fn(), isPending: false }),
  fetchBayDeactivationImpact: vi.fn(),
  useDeleteBay: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

describe('BaySettingsTab', () => {
  afterEach(() => {
    access.role = 'ADMIN'
  })

  it('WHEN the member lacks bay.create THEN the create button is hidden', () => {
    access.role = 'ACCOUNTING'
    render(
      <MemoryRouter>
        <BaySettingsTab />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: deSettings.bays.createButton })).not.toBeInTheDocument()
  })

  it('keeps the create action and renders no heading of its own (AUT-1165)', () => {
    render(
      <MemoryRouter>
        <BaySettingsTab />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('heading', { name: deSettings.tabs.bays })).not.toBeInTheDocument()
    expect(screen.queryByText('Werkstatt-Arbeitsplätze und ihre Reihenfolge verwalten.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.bays.createButton })).toBeInTheDocument()
    expect(vi.mocked(useBays)).toHaveBeenCalledWith({
      includeInactive: true,
      limit: 100,
    })
  })

  // AUT-952: Kompakte Texte — active bay rows show no repeated Aktiv badge.
  it('WHEN active and inactive bays are rendered THEN active rows omit Aktiv while inactive rows show Inaktiv', () => {
    vi.mocked(useBays).mockReturnValueOnce({
      data: {
        data: [
          { id: 'bay-1', name: 'Bühne 1', isActive: true, sortOrder: 1 },
          { id: 'bay-2', name: 'Bühne 2', isActive: false, sortOrder: 2 },
        ],
        meta: { total: 2, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as never)

    render(
      <MemoryRouter>
        <BaySettingsTab />
      </MemoryRouter>,
    )

    const activeRow = screen.getByText('Bühne 1').closest('tr')!
    expect(activeRow).not.toHaveTextContent(deSettings.bays.active)
    expect(screen.getByText(deSettings.bays.inactive)).toBeInTheDocument()
  })

  describe('update and delete permissions (AUT-2142)', () => {
    const bayRows = () =>
      vi.mocked(useBays).mockReturnValue({
        data: {
          data: [{ id: 'bay-1', name: 'Bühne 1', isActive: true, sortOrder: 1 }],
          meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
        },
        isLoading: false,
      } as never)

    const renderTab = () =>
      render(
        <MemoryRouter>
          <BaySettingsTab />
        </MemoryRouter>,
      )

    it('WHEN the member holds bay.update and bay.delete THEN the name is inline editable and both row actions show', () => {
      access.role = 'ADMIN'
      bayRows()
      renderTab()
      expect(screen.getByRole('button', { name: /Bühne 1/ })).toBeInTheDocument()
      fireEvent.contextMenu(screen.getByText('Bühne 1').closest('tr')!)
      expect(screen.getByText(deSettings.bays.delete)).toBeInTheDocument()
      expect(screen.getByText(deSettings.legalEntities.table.deactivate)).toBeInTheDocument()
    })

    it('WHEN the member holds neither bay.update nor bay.delete THEN the name is read-only and no row action shows', () => {
      access.role = 'ACCOUNTING'
      bayRows()
      renderTab()
      expect(screen.getByText('Bühne 1')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Bühne 1/ })).not.toBeInTheDocument()
      fireEvent.contextMenu(screen.getByText('Bühne 1').closest('tr')!)
      expect(screen.queryByText(deSettings.bays.delete)).not.toBeInTheDocument()
      expect(screen.queryByText(deSettings.legalEntities.table.deactivate)).not.toBeInTheDocument()
    })
  })
})
