import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as tyreStorageApi from '@/api/tyre-storage'
import * as locationsApi from '@/api/locations'
import { fetchWithAuth } from '@/api/client'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../locales/de/inventory.json'
import enInventory from '../../../../../locales/en/inventory.json'
import TyreStorageListPage from './TyreStorageListPage'

registerGermanUiForTests()
vi.mock('@/api/tyre-storage')
vi.mock('@/api/locations')
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: () => <div data-testid="customer-search" />,
}))
vi.mock('@/features/tyre-storage/TyreSetFormDialog', () => ({
  TyreSetFormDialog: () => null,
}))

function renderPage(path = '/workshop/tyre-storage') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <TyreStorageListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('TyreStorageListPage', () => {
  beforeEach(() => {
    vi.mocked(tyreStorageApi.useTyreSets).mockReturnValue({
      data: { data: [], meta: { pageCount: 1 } },
      isLoading: false,
    } as never)
    vi.mocked(tyreStorageApi.useDueTyreSets).mockReturnValue({
      data: { data: [] },
      isLoading: false,
    } as never)
    vi.mocked(locationsApi.useLocations).mockReturnValue({ data: [] } as never)
    vi.mocked(fetchWithAuth).mockReset()
  })

  it('renders the inventory list title without raw i18n keys', () => {
    renderPage()
    expect(screen.queryByText(/tyreStorage\./)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: deInventory.tyreStorage.list.title })).toBeInTheDocument()
  })

  async function openStatusSelect() {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
      scrollIntoView: () => undefined,
    })
    renderPage()
    const trigger = screen
      .getAllByText(deInventory.tyreStorage.list.filters.status)
      .map((label) => label.parentElement!.querySelector('button[role="combobox"]'))
      .find((candidate): candidate is HTMLButtonElement => candidate !== null)!
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    return screen.findByRole('listbox')
  }

  it('offers Am Fahrzeug instead of Zurückgegeben in the status filter (AUT-1115)', async () => {
    const listbox = await openStatusSelect()
    expect(within(listbox).getByRole('option', { name: 'Am Fahrzeug' })).toBeInTheDocument()
    expect(within(listbox).queryByRole('option', { name: 'Zurückgegeben' })).not.toBeInTheDocument()
  })

  it('requests status=ON_VEHICLE when Am Fahrzeug is picked (AUT-1115)', async () => {
    const listbox = await openStatusSelect()
    fireEvent.click(await within(listbox).findByRole('option', { name: 'Am Fahrzeug' }))
    await waitFor(() => {
      const params = vi.mocked(tyreStorageApi.useTyreSets).mock.calls.at(-1)?.[0]
      expect(params).toMatchObject({ status: 'ON_VEHICLE' })
    })
  })

  it('renders list action buttons from the registry with data-action-id (AUT-706)', () => {
    const { container } = renderPage()
    for (const id of ['tyreSet.exportDueCsv', 'tyreSet.create', 'tyreSet.showAll', 'tyreSet.showDue']) {
      expect(container.querySelector(`[data-action-id="${id}"]`)).toBeInTheDocument()
    }
  })

  it('toasts to select a customer when Cmd+K create arrives without one (AUT-706)', async () => {
    renderPage('/workshop/tyre-storage?action=tyreSet.create')
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(deInventory.tyreStorage.list.selectCustomerToCreate)
    })
  })

  it('switches to the due list when Cmd+K show-due arrives (AUT-706)', async () => {
    vi.mocked(tyreStorageApi.useDueTyreSets).mockReturnValue({
      data: { data: [{ id: 'due-1', vehiclePlate: 'W-706', season: 'WINTER', status: 'IN_STORAGE' }] },
      isLoading: false,
    } as never)
    renderPage('/workshop/tyre-storage?action=tyreSet.showDue')
    expect(await screen.findByText('W-706')).toBeInTheDocument()
  })

  it.each(['de', 'en'] as const)('requests the due CSV export in the UI language %s (AUT-1121)', async (language) => {
    await changeUiLanguage(language)
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, text: async () => 'csv' } as unknown as Response)
    renderPage()

    fireEvent.click(screen.getByRole('button', {
      name: (language === 'en' ? enInventory : deInventory).actions.exportDueCsv,
    }))

    await waitFor(() => {
      expect(fetchWithAuth).toHaveBeenCalledWith('/api/tyre-sets/due-for-swap/export', {
        headers: { 'Accept-Language': language },
      })
    })
  })
})
