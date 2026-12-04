import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as tyreStorageApi from '@/api/tyre-storage'
import * as locationsApi from '@/api/locations'
import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../locales/de/inventory.json'
import TyreStorageListPage from './TyreStorageListPage'

registerGermanUiForTests()
vi.mock('@/api/tyre-storage')
vi.mock('@/api/locations')
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: () => <div data-testid="customer-search" />,
}))
vi.mock('@/features/tyre-storage/TyreSetFormDialog', () => ({
  TyreSetFormDialog: () => null,
}))

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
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
})
