import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { useBays } from '@/api/bays'
import deSettings from '../../../../../locales/de/settings.json'
import { BaySettingsTab } from './BaySettingsTab'

const deleteBay = vi.hoisted(() => vi.fn())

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
  useDeleteBay: () => ({ mutateAsync: deleteBay, isPending: false }),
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

  const twoBays = {
    data: {
      data: [
        { id: 'bay-1', name: 'Bühne 1', isActive: true, sortOrder: 1 },
        { id: 'bay-2', name: 'Bühne 2', isActive: false, sortOrder: 2 },
      ],
      meta: { total: 2, page: 1, limit: 100, totalPages: 1 },
    },
    isLoading: false,
  } as never

  async function openRowMenu(name: string) {
    vi.mocked(useBays).mockReturnValue(twoBays)
    render(
      <MemoryRouter>
        <BaySettingsTab />
      </MemoryRouter>,
    )
    fireEvent.keyDown(screen.getAllByRole('button', { name: new RegExp('Aktionen für ' + name) })[0], { key: 'Enter' })
  }

  // AUT-2151
  it('WHEN the actions of an active bay are opened THEN only Deaktivieren is offered, no Löschen', async () => {
    await openRowMenu('Bühne 1')
    expect(await screen.findByRole('menuitem', { name: deSettings.legalEntities.table.deactivate })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: deSettings.bays.delete })).not.toBeInTheDocument()
  })

  it('WHEN Löschen of an inactive bay is chosen THEN a confirmation comes first and cancelling deletes nothing, confirming deletes', async () => {
    deleteBay.mockResolvedValue({ id: 'bay-2', deleted: true })
    await openRowMenu('Bühne 2')
    fireEvent.click(await screen.findByRole('menuitem', { name: deSettings.bays.delete }))

    const dialog = await screen.findByRole('alertdialog', { name: deSettings.bays.deleteConfirm.title })
    expect(deleteBay).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(deleteBay).not.toHaveBeenCalled()

    fireEvent.keyDown((await screen.findAllByRole('button', { name: /Aktionen für Bühne 2/ }))[0], { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: deSettings.bays.delete }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: deSettings.bays.deleteConfirm.confirm }),
    )
    await waitFor(() => expect(deleteBay).toHaveBeenCalledWith('bay-2'))
  })
})
