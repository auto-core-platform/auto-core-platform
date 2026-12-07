import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { fetchBayDeactivationImpact, useBays, useUpdateBay } from '@/api/bays'
import deSettings from '../../../../../locales/de/settings.json'
import { BaySettingsTab } from './BaySettingsTab'

vi.mock('@/api/bays', () => ({
  useBays: vi.fn(() => ({
    data: {
      data: [],
      meta: { total: 0, page: 1, limit: 100, totalPages: 1 },
    },
    isLoading: false,
  })),
  useCreateBay: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateBay: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  fetchBayDeactivationImpact: vi.fn(),
  useDeleteBay: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

describe('BaySettingsTab', () => {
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

  describe('AUT-2136 deactivation', () => {
    const mutateAsync = vi.fn()

    function renderWithActiveBay() {
      mutateAsync.mockReset().mockResolvedValue({})
      vi.mocked(useUpdateBay).mockReturnValue({ mutateAsync, isPending: false } as never)
      vi.mocked(useBays).mockReturnValue({
        data: {
          data: [{ id: 'bay-1', name: 'Bühne 1', isActive: true, sortOrder: 1 }],
          meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
        },
        isLoading: false,
      } as never)
      render(
        <MemoryRouter>
          <BaySettingsTab />
        </MemoryRouter>,
      )
      fireEvent.contextMenu(screen.getByText('Bühne 1').closest('tr')!)
      fireEvent.click(screen.getByRole('button', { name: deSettings.legalEntities.table.deactivate }))
    }

    it('WHEN the bay has open orders THEN a confirmation shows the count and a planner link and saves only after confirming', async () => {
      vi.mocked(fetchBayDeactivationImpact).mockResolvedValue({ openOrders: 3 })
      renderWithActiveBay()

      const dialog = await screen.findByRole('alertdialog', { name: deSettings.bays.deactivate.title })
      expect(dialog).toHaveTextContent('3 offene Aufträge auf Bühne 1')
      expect(screen.getByRole('link', { name: deSettings.bays.deactivate.plannerLink })).toHaveAttribute(
        'href',
        '/workshop/planner',
      )
      expect(mutateAsync).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: deSettings.bays.deactivate.confirm }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'bay-1', data: { isActive: false } }))
    })

    it('WHEN the confirmation is cancelled THEN nothing is saved', async () => {
      vi.mocked(fetchBayDeactivationImpact).mockResolvedValue({ openOrders: 1 })
      renderWithActiveBay()

      await screen.findByRole('alertdialog', { name: deSettings.bays.deactivate.title })
      fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(mutateAsync).not.toHaveBeenCalled()
    })

    it('WHEN the bay has no open orders THEN it is deactivated without a question', async () => {
      vi.mocked(fetchBayDeactivationImpact).mockResolvedValue({ openOrders: 0 })
      renderWithActiveBay()

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'bay-1', data: { isActive: false } }))
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('WHEN the booking check fails THEN the bay is not deactivated', async () => {
      vi.mocked(fetchBayDeactivationImpact).mockRejectedValue(new Error('boom'))
      renderWithActiveBay()

      await waitFor(() => expect(fetchBayDeactivationImpact).toHaveBeenCalled())
      expect(mutateAsync).not.toHaveBeenCalled()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })
})
