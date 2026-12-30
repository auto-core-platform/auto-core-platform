import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as tyreStorageApi from '@/api/tyre-storage'
import * as tyreStorageListApi from '@/api/tyre-storage-list'
import * as locationsApi from '@/api/locations'
import { fetchWithAuth } from '@/api/client'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import deInventory from '../../../../../locales/de/inventory.json'
import enInventory from '../../../../../locales/en/inventory.json'
import TyreStorageListPage from './TyreStorageListPage'

registerGermanUiForTests()
vi.mock('@/api/tyre-storage')
vi.mock('@/api/tyre-storage-list')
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
vi.mock('@/features/tyre-storage/TyreSetEinlagernFlow', () => ({
  TyreSetEinlagernFlow: ({ open, customerId }: { open: boolean; customerId?: string }) =>
    open ? <div data-testid="einlagern-flow" data-customer-id={customerId ?? ''} /> : null,
}))
const access = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(access.role) }
})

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
    vi.mocked(tyreStorageListApi.useTyreSetListState).mockReturnValue({
      rows: [],
      tableProps: { pageCount: 1, isLoading: false },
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
      const params = vi.mocked(tyreStorageListApi.useTyreSetListState).mock.calls.at(-1)?.[1]
      expect(params).toMatchObject({ status: 'ON_VEHICLE' })
    })
  })

  it('shows exactly one search field and sends its value as search (AUT-2093)', async () => {
    renderPage()
    expect(screen.queryByPlaceholderText(deCommon.dataTable.filterPlaceholder)).not.toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText(deInventory.tyreStorage.list.filters.searchPlateVin), {
      target: { value: 'G-482UA' },
    })
    await waitFor(() => {
      const params = vi.mocked(tyreStorageListApi.useTyreSetListState).mock.calls.at(-1)?.[1]
      expect(params).toMatchObject({ search: 'G-482UA' })
    })
  })

  it('renders list action buttons from the registry with data-action-id (AUT-706)', () => {
    const { container } = renderPage()
    for (const id of ['tyreSet.exportDueCsv', 'tyreSet.create', 'tyreSet.showAll', 'tyreSet.showDue']) {
      expect(container.querySelector(`[data-action-id="${id}"]`)).toBeInTheDocument()
    }
  })

  it('opens the Einlagern flow empty when Cmd+K create arrives without a customer filter (AUT-1130)', async () => {
    renderPage('/workshop/tyre-storage?action=tyreSet.create')
    expect(await screen.findByTestId('einlagern-flow')).toHaveAttribute('data-customer-id', '')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('opens the Einlagern flow from + Reifensatz without a customer filter (AUT-1130)', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.tyreSet }))
    expect(screen.getByTestId('einlagern-flow')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('offers TECH neither the create button nor the Cmd+K create action (AUT-1130)', () => {
    access.role = 'TECH'
    try {
      const { container } = renderPage('/workshop/tyre-storage?action=tyreSet.create')
      expect(container.querySelector('[data-action-id="tyreSet.create"]')).not.toBeInTheDocument()
      expect(screen.queryByTestId('einlagern-flow')).not.toBeInTheDocument()
    } finally {
      access.role = 'ADMIN'
    }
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
        timeoutMs: EXPORT_REQUEST_TIMEOUT_MS,
      })
    })
  })
})

describe('TyreStorageListPage due view (AUT-1123)', () => {
  const base = {
    season: 'WINTER',
    status: 'IN_STORAGE',
    locationCode: 'RACK-A',
    binLabel: 'B-4',
    customerPhone: '+43650113001',
    nextWorkshopOrder: null,
    latestMeasurement: null,
  }
  const dueRows = [
    {
      ...base,
      id: 'w',
      label: 'Winterräder W-1130QA',
      vehiclePlate: 'W-1130QA',
      plannedSwapOn: '2026-12-05',
      nextWorkshopOrder: { id: 'o1', orderNumber: 'WO-2026-0074', scheduledStartAt: '2026-12-01T08:00:00.000Z' },
    },
    {
      ...base,
      id: 't',
      label: 'Winterräder T-1130QA',
      vehiclePlate: 'T-1130QA',
      plannedSwapOn: '2026-12-05',
      nextWorkshopOrder: { id: 'o2', orderNumber: 'WO-2026-0075', scheduledStartAt: '2026-12-02T08:00:00.000Z' },
      latestMeasurement: { worstStatus: 'URGENT' },
    },
    {
      ...base,
      id: 'u',
      label: 'Winterräder U-1',
      vehiclePlate: 'U-1',
      plannedSwapOn: '2026-12-03',
      latestMeasurement: { worstStatus: 'GOOD' },
    },
  ]

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T09:00:00.000Z'))
    vi.mocked(tyreStorageListApi.useTyreSetListState).mockReturnValue({
      rows: [],
      tableProps: { pageCount: 1, isLoading: false },
    } as never)
    vi.mocked(tyreStorageApi.useDueTyreSets).mockReturnValue({
      data: { data: dueRows },
      isLoading: false,
    } as never)
    vi.mocked(locationsApi.useLocations).mockReturnValue({ data: [] } as never)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function groupOf(heading: string) {
    return within(screen.getByRole('heading', { name: new RegExp(heading) }).closest('section')!)
  }

  it('groups booked sets by appointment day and links the order', () => {
    renderPage('/workshop/tyre-storage?action=tyreSet.showDue')
    const due = deInventory.tyreStorage.list.due

    const tomorrow = groupOf(due.groups.tomorrow)
    expect(tomorrow.getByText('W-1130QA')).toBeInTheDocument()
    expect(tomorrow.getByRole('link', { name: 'WO-2026-0074' })).toHaveAttribute('href', '/workshop/orders/o1')
    const dayAfter = groupOf(due.groups.dayAfter)
    expect(dayAfter.getByText('T-1130QA')).toBeInTheDocument()
    expect(dayAfter.getByRole('link', { name: 'WO-2026-0075' })).toBeInTheDocument()
  })

  it('puts sets without an open order into Ohne Termin', () => {
    renderPage('/workshop/tyre-storage?action=tyreSet.showDue')
    const unbooked = groupOf(deInventory.tyreStorage.list.due.groups.unbooked)
    expect(unbooked.getByText('U-1')).toBeInTheDocument()
    expect(unbooked.queryByRole('link', { name: /WO-/ })).not.toBeInTheDocument()
  })

  it('shows Dringend only for an urgent measurement and a tappable phone with location', () => {
    renderPage('/workshop/tyre-storage?action=tyreSet.showDue')
    const due = deInventory.tyreStorage.list.due
    expect(groupOf(due.groups.dayAfter).getByText(due.urgency.URGENT)).toBeInTheDocument()
    expect(groupOf(due.groups.unbooked).queryByText(due.urgency.URGENT)).not.toBeInTheDocument()
    expect(groupOf(due.groups.unbooked).queryByText(due.urgency.RECOMMENDED)).not.toBeInTheDocument()
    expect(groupOf(due.groups.tomorrow).getByText('RACK-A · B-4')).toBeInTheDocument()
    expect(groupOf(due.groups.tomorrow).getByRole('link', { name: '+43650113001' })).toHaveAttribute(
      'href',
      'tel:+43650113001',
    )
  })

  it('shows the empty state without rows', () => {
    vi.mocked(tyreStorageApi.useDueTyreSets).mockReturnValue({ data: { data: [] }, isLoading: false } as never)
    renderPage('/workshop/tyre-storage?action=tyreSet.showDue')
    expect(screen.getByText(deInventory.tyreStorage.list.due.empty)).toBeInTheDocument()
  })
})

describe('TyreStorageListPage: empty search and other sites (AUT-4189)', () => {
  const HIT = { id: 'set-9', label: 'Winterreifen Octavia', siteName: 'Wien', status: 'IN_STORAGE', locationCode: 'RL-A', binLabel: '02' }
  const answer = (body: object) => vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))
  const list = (tableProps: object) =>
    vi.mocked(tyreStorageListApi.useTyreSetListState).mockReturnValue({ rows: [], tableProps: { pageCount: 1, isLoading: false, ...tableProps } } as never)
  const elsewhereCalls = () => vi.mocked(fetchWithAuth).mock.calls.filter(([url]) => String(url).startsWith('/api/tyre-sets/elsewhere'))
  const search = (value: string) =>
    fireEvent.change(screen.getByPlaceholderText(deInventory.tyreStorage.list.filters.searchPlateVin), { target: { value } })

  beforeEach(() => {
    list({})
    vi.mocked(tyreStorageApi.useDueTyreSets).mockReturnValue({ data: { data: [] }, isLoading: false } as never)
    vi.mocked(locationsApi.useLocations).mockReturnValue({ data: [] } as never)
    vi.mocked(fetchWithAuth).mockReset()
  })

  it('names the match at the other site under the empty search', async () => {
    answer({ activeSiteName: 'Graz', total: 1, data: [HIT] })
    renderPage()
    search('Gruber')
    const hint = await screen.findByTestId('tyre-sets-elsewhere')
    expect(hint).toHaveTextContent('Kein Treffer in Graz.')
    expect(hint).toHaveTextContent('1 Satz in Wien: Winterreifen Octavia, RL-A · 02')
    expect(String(elsewhereCalls().at(-1)![0])).toBe('/api/tyre-sets/elsewhere?search=Gruber')
  })

  it('lists several matches and counts the ones not shown', async () => {
    answer({ activeSiteName: 'Graz', total: 3, data: [HIT, { ...HIT, id: 'set-10', label: 'Sommer', status: 'ON_VEHICLE' }] })
    renderPage()
    search('Gruber')
    const hint = await screen.findByTestId('tyre-sets-elsewhere')
    expect(hint).toHaveTextContent('3 Sätze an anderen Standorten:')
    expect(hint).toHaveTextContent('Wien: Sommer, Am Fahrzeug')
    expect(hint).toHaveTextContent('+1 weiterer')
  })

  it('shows nothing when no other site has a match', async () => {
    answer({ activeSiteName: 'Graz', total: 0, data: [] })
    renderPage()
    search('Gruber')
    await waitFor(() => expect(elsewhereCalls()).toHaveLength(1))
    expect(screen.queryByTestId('tyre-sets-elsewhere')).not.toBeInTheDocument()
  })

  it('asks nothing without a search term or when the list failed', async () => {
    renderPage()
    expect(elsewhereCalls()).toHaveLength(0)
    list({ isError: true })
    search('Gruber')
    await waitFor(() => {
      expect(vi.mocked(tyreStorageListApi.useTyreSetListState).mock.calls.at(-1)?.[1]).toMatchObject({ search: 'Gruber' })
    })
    expect(elsewhereCalls()).toHaveLength(0)
  })

  it('asks nothing while the condition filter is set, which the lookup cannot apply (AUT-4196)', async () => {
    answer({ activeSiteName: 'Graz', total: 1, data: [HIT] })
    renderPage('/workshop/tyre-storage?condition=LOW_TREAD')
    search('Gruber')
    await waitFor(() => {
      expect(vi.mocked(tyreStorageListApi.useTyreSetListState).mock.calls.at(-1)?.[1]).toMatchObject({ search: 'Gruber', condition: 'LOW_TREAD' })
    })
    expect(elsewhereCalls()).toHaveLength(0)
    expect(screen.queryByTestId('tyre-sets-elsewhere')).not.toBeInTheDocument()
  })

  it('claims nothing about this site on an empty later page of a sorted list', async () => {
    answer({ activeSiteName: 'Graz', total: 1, data: [HIT] })
    renderPage('/workshop/tyre-storage?plate=Gruber&sortField=vehiclePlate&page=2')
    await waitFor(() => {
      expect(vi.mocked(tyreStorageListApi.useTyreSetListState).mock.calls.at(-1)?.[1]).toMatchObject({ search: 'Gruber', page: 2 })
    })
    expect(elsewhereCalls()).toHaveLength(0)
    expect(screen.queryByTestId('tyre-sets-elsewhere')).not.toBeInTheDocument()
  })

  it('starts on page 1 again for a new search, then names the match elsewhere', async () => {
    answer({ activeSiteName: 'Graz', total: 1, data: [HIT] })
    renderPage('/workshop/tyre-storage?sortField=vehiclePlate&page=2')
    search('Gruber')
    expect(await screen.findByTestId('tyre-sets-elsewhere')).toHaveTextContent('1 Satz in Wien')
    expect(vi.mocked(tyreStorageListApi.useTyreSetListState).mock.calls.at(-1)?.[1]).toMatchObject({ search: 'Gruber', page: 1 })
  })
})
