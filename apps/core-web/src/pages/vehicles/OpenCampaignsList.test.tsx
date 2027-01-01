import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import deCommon from '../../../../../locales/de/common.json'
import { deVehicles } from '@/test/de-vehicles'
import OpenCampaignsList from './OpenCampaignsList'

const role = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))
vi.mock('@/api/vehicle-notices')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('./NoticeResolveDialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./NoticeResolveDialog')>()),
  NoticeResolveDialog: ({
    status,
    onConfirm,
  }: {
    status: string
    onConfirm: (result: { orderId: string | null; reason: string }) => void
  }) => (
    <button data-testid='resolve-dialog' onClick={() => onConfirm({ orderId: null, reason: 'OTHER_DEALER' })}>
      {status}
    </button>
  ),
}))

const openOrder = { id: 'order-9', order_number: 'WO-2026-0009', status: 'INTAKE' }
const item = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    type: 'CAMPAIGN',
    status: 'OPEN',
    title: `Synthetic campaign ${id}`,
    external_ref: 'SYN-9',
    workshop_order_id: null,
    workshop_order_number: null,
    open_order: null,
    customer: null,
    vehicle: { id: 'v-1', make: 'Skoda', model: 'Octavia', plate: 'W-1234' },
    ...extra,
  }) as never

function mockQuery(state: Record<string, unknown>) {
  vi.mocked(noticesApi.useOpenNoticeMakes).mockReturnValue({
    data: [{ key: 'SKODA', label: 'Skoda', count: 3 }],
  } as never)
  vi.mocked(noticesApi.useOpenVehicleNotices).mockReturnValue({
    data: undefined,
    isError: false,
    isSuccess: false,
    isPending: false,
    refetch: vi.fn(),
    ...state,
  } as never)
}

function renderList(url = '/') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <OpenCampaignsList />
    </MemoryRouter>,
  )
}

const mutateAsync = vi.fn()
const resolveMutation = vi.fn()
const action = {
  external_ref: 'SYN-9',
  type: 'CAMPAIGN',
  title: 'Synthetic brake line check',
  due_date: '2027-03-31',
  total: 25,
  open: 21,
  planned: 2,
  done: 1,
  dismissed: 1,
}

describe('OpenCampaignsList', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    role.current = 'ADMIN'
    mutateAsync.mockResolvedValue({ added: ['a'], failed: [] })
    vi.mocked(noticesApi.useResolveOpenNotice).mockReturnValue({ mutateAsync: resolveMutation, isPending: false } as never)
    vi.mocked(noticesApi.useAddNoticeTasks).mockReturnValue({ mutateAsync, isPending: false } as never)
    await ensureNamespaceLoaded('vehicles')
  })
  afterEach(cleanup)

  it('lists open campaigns with a link to the vehicle', () => {
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

    renderList()

    expect(screen.getByText('Synthetic campaign a')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Skoda Octavia/ }).getAttribute('href')).toBe('/vehicles/v-1')
  })

  it('starts filtered on the campaign code from the URL (AUT-1798)', () => {
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

    renderList('/vehicles/open-campaigns?code=UIA-RC-77')

    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('UIA-RC-77')
    expect(vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls[0][0]).toMatchObject({ external_ref: 'UIA-RC-77' })
  })

  it('applies a code from the URL while the list is already open (AUT-1798)', () => {
    mockQuery({ data: { data: [item('a')], total: 1, actions: [action], actions_total: 1 }, isSuccess: true })
    let go: (to: string) => void = () => undefined
    function Nav() {
      go = useNavigate()
      return null
    }
    render(
      <MemoryRouter initialEntries={['/vehicles/open-campaigns']}>
        <Nav />
        <OpenCampaignsList />
      </MemoryRouter>,
    )
    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('')
    fireEvent.click(screen.getByTestId('open-campaigns-action'))
    const selected = vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls
    expect(selected[selected.length - 1][0].action_ref).toBeDefined()

    act(() => go('/vehicles/open-campaigns?code=UIA-RC-77'))

    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('UIA-RC-77')
    const calls = vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls
    expect(calls[calls.length - 1][0]).toMatchObject({ external_ref: 'UIA-RC-77', action_ref: undefined, page: 1 })

    act(() => go('/vehicles/open-campaigns?code=UIA-RC-78'))

    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('UIA-RC-78')
  })

  describe('type switch (AUT-1790)', () => {
    // The list query is the call with the page size; the type switch adds three limit-1 count queries.
    const lastFilters = () => {
      const lists = vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls.filter(([filters]) => filters.limit === 25)
      return lists[lists.length - 1][0]
    }
    const mockCounts = () =>
      vi.mocked(noticesApi.useOpenVehicleNotices).mockImplementation(((filters: { type?: string }) => ({
        data: { data: [item('a')], total: filters.type === 'RECALL' ? 4 : filters.type === 'CAMPAIGN' ? 6 : 10 },
        isError: false,
        isSuccess: true,
        isPending: false,
        refetch: vi.fn(),
      })) as never)

    it('shows counts per type and filters by recalls, then back to all', () => {
      mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })
      mockCounts()
      renderList()
      const group = screen.getByRole('group', { name: deVehicles.openCampaigns.typeFilter.label })
      expect(within(group).getByRole('button', { name: /Alle \(10\)/ })).toBeTruthy()
      expect(within(group).getByRole('button', { name: /Kampagnen \(6\)/ })).toBeTruthy()

      fireEvent.click(within(group).getByRole('button', { name: /Rückrufe \(4\)/ }))
      expect(lastFilters()).toMatchObject({ type: 'RECALL', page: 1 })
      expect(within(group).getByRole('button', { name: /Rückrufe/ }).getAttribute('aria-pressed')).toBe('true')

      fireEvent.click(within(group).getByRole('button', { name: /Alle/ }))
      expect(lastFilters().type).toBeUndefined()
    })

    it('restores the selection from the URL', () => {
      mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })
      renderList('/vehicles/open-campaigns?type=CAMPAIGN')
      expect(vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls[0][0]).toMatchObject({ type: 'CAMPAIGN' })
      expect(screen.getByRole('button', { name: /Kampagnen/ }).getAttribute('aria-pressed')).toBe('true')
    })

    it('ignores an unknown type in the URL', () => {
      mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })
      renderList('/vehicles/open-campaigns?type=BOGUS')
      expect(vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls[0][0].type).toBeUndefined()
    })
  })

  it('shows the due date with remaining time, marking overdue rows, and the due mileage', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
    try {
      mockQuery({
        data: {
          data: [
            { ...(item('a') as object), due_date: '2026-11-15', due_mileage: null },
            { ...(item('b') as object), due_date: '2027-03-31', due_mileage: 120000 },
            { ...(item('c') as object), due_date: null, due_mileage: null },
          ],
          total: 3,
        },
        isSuccess: true,
      })

      renderList()

      expect(screen.getByText('Fällig am 15.11.2026')).toBeTruthy()
      expect(screen.getByText('Überfällig seit 21 Tagen')).toBeTruthy()
      expect(screen.getByText('Fällig am 31.03.2027')).toBeTruthy()
      expect(screen.getByText('In 115 Tagen')).toBeTruthy()
      expect(screen.getByText(/Fällig bei 120/)).toBeTruthy()
      expect(screen.getAllByTestId('open-campaign-due')).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('passes the campaign code filter and offers the makes as a selection', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.code), { target: { value: ' SYN-9 ' } })

    expect(screen.getByRole('combobox', { name: deVehicles.openCampaigns.filters.make }).textContent).toBe(
      deVehicles.openCampaigns.filters.allMakes,
    )
    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(
      expect.objectContaining({ external_ref: 'SYN-9', page: 1 }),
    )
  })

  it('passes the trimmed search together with the code and resets to page 1', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.code), { target: { value: 'SYN-9' } })
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.search), { target: { value: ' w-12345ab ' } })

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'w-12345ab', external_ref: 'SYN-9', page: 1 }),
    )
  })

  it.each([
    ['NEW', deVehicles.openCampaigns.ownership.NEW, 'cust-1'],
    ['USED', deVehicles.openCampaigns.ownership.USED, null],
    ['DEMO', deVehicles.openCampaigns.ownership.DEMO, null],
    ['CUSTOMER', deVehicles.openCampaigns.ownership.noCustomer, null],
  ])('marks %s vehicles in the row (AUT-1797)', (inventoryRole, label, customerId) => {
    mockQuery({
      data: {
        data: [item('a', { vehicle: { id: 'v-1', make: 'VW', model: 'Golf', plate: 'E12-2', inventory_role: inventoryRole, customer_id: customerId } })],
        total: 1,
      },
      isSuccess: true,
    })

    renderList()

    expect(screen.getByTestId('open-campaign-ownership').textContent).toBe(label)
  })

  it('shows no ownership badge for a customer vehicle with a customer (AUT-1797)', () => {
    mockQuery({
      data: {
        data: [item('a', { vehicle: { id: 'v-1', make: 'VW', model: 'Golf', plate: 'W-1', inventory_role: 'CUSTOMER', customer_id: 'cust-1' } })],
        total: 1,
      },
      isSuccess: true,
    })

    renderList()

    expect(screen.queryByTestId('open-campaign-ownership')).toBeNull()
  })

  it('filters by customer vehicles or stock and resets to page 1 (AUT-1797)', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    const select = screen.getByLabelText(deVehicles.openCampaigns.filters.ownership)
    fireEvent.change(select, { target: { value: 'STOCK' } })
    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ ownership: 'STOCK', page: 1 }))
    expect(screen.getByText(deVehicles.openCampaigns.emptyState)).toBeTruthy()

    fireEvent.change(select, { target: { value: 'all' } })
    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ ownership: undefined }))
  })

  it('shows the empty state', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()

    expect(screen.getByText(deVehicles.openCampaigns.empty).textContent).toBe(deVehicles.openCampaigns.empty)
  })

  it('names the active filters in the empty state and resets them', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList('/?code=SYN-9')
    expect(
      screen.getByText(deVehicles.openCampaigns.emptyFor.replace('{{scope}}', deVehicles.openCampaigns.scope.code.replace('{{value}}', 'SYN-9'))),
    ).toBeInTheDocument()
    expect(screen.queryByText(deVehicles.openCampaigns.empty)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.resetFilters }))

    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('')
    expect(screen.getByText(deVehicles.openCampaigns.empty)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deVehicles.openCampaigns.resetFilters })).not.toBeInTheDocument()
  })

  it.each([
    ['status', () => fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.state), { target: { value: 'DONE' } })],
    ['ownership', () => fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.ownership), { target: { value: 'STOCK' } })],
  ])('keeps the generic filter text and a working reset button when only the %s filter is set', (_name, setFilter) => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    setFilter()

    expect(screen.getByText(deVehicles.openCampaigns.emptyState)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.resetFilters }))
    expect(screen.getByText(deVehicles.openCampaigns.empty)).toBeInTheDocument()
    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(
      expect.objectContaining({ ownership: undefined, state: undefined }),
    )
  })

  it('resets the type filter from the URL as well', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList('/?type=RECALL')
    expect(screen.getByText(deVehicles.openCampaigns.emptyState)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.resetFilters }))

    expect(screen.getByText(deVehicles.openCampaigns.empty)).toBeInTheDocument()
    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ type: undefined }))
  })

  it('shows the error state', () => {
    mockQuery({ isError: true })

    renderList()

    expect(screen.getByRole('alert')).toHaveTextContent(deVehicles.openCampaigns.loadFailed)
  })

  it('retries the query from the error state', () => {
    const refetch = vi.fn()
    mockQuery({ isError: true, refetch })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.loading.retry }))

    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('shows a loading status instead of an empty page while loading', () => {
    mockQuery({ isPending: true })

    renderList()

    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByText(deVehicles.openCampaigns.empty)).not.toBeInTheDocument()
  })

  it('pages through the list', () => {
    mockQuery({ data: { data: [item('a')], total: 60 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.next }))

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
  })

  it('shows a toast when resolving fails', async () => {
    resolveMutation.mockRejectedValue(new Error('boom'))
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.dismiss }))
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deVehicles.notices.resolveFailed))
  })

  it('keeps the selection when a single row is resolved', async () => {
    resolveMutation.mockResolvedValue({})
    mockQuery({ data: { data: [item('a'), item('b')], total: 2 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Synthetic campaign a auswählen' }))
    fireEvent.click(screen.getAllByRole('button', { name: deVehicles.notices.markDone })[1]!)
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deVehicles.notices.resolved))
    expect(screen.getByText('1 ausgewählt')).toBeTruthy()
  })

  it('marks the selected campaigns done in one go and reports partial failures', async () => {
    resolveMutation.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('boom'))
    mockQuery({ data: { data: [item('a'), item('b')], total: 2 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.selectAll }))
    expect(screen.getByText('2 ausgewählt')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.bulk.markDone }))
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() => expect(resolveMutation).toHaveBeenCalledTimes(2))
    expect(resolveMutation).toHaveBeenCalledWith({
      vehicleId: 'v-1',
      id: 'a',
      data: { status: 'DONE', workshop_order_id: null, resolution_reason: 'OTHER_DEALER' },
    })
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('1 von 2 Hinweisen konnten nicht abgeschlossen werden.'),
    )
    expect(screen.getByText('1 ausgewählt')).toBeTruthy()
  })

  it('reports a fully successful bulk run', async () => {
    resolveMutation.mockResolvedValue({})
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Synthetic campaign a auswählen' }))
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.bulk.markDone }))
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('1 Hinweis abgeschlossen.'))
  })

  it('falls back to the last page when resolving shrinks the list below the current page', () => {
    mockQuery({ data: { data: [item('a')], total: 30 }, isSuccess: true })
    const view = renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.next }))
    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))

    mockQuery({ data: { data: [], total: 25 }, isSuccess: true })
    view.rerender(
      <MemoryRouter>
        <OpenCampaignsList />
      </MemoryRouter>,
    )

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }))
  })

  it('shows the counters per action and the total of hits', () => {
    mockQuery({ data: { data: [item('a')], total: 24, actions: [action], actions_total: 1 }, isSuccess: true })

    renderList()

    const card = screen.getByTestId('open-campaigns-action')
    expect(card.textContent).toContain('Synthetic brake line check')
    for (const [label, value] of [['Fahrzeuge', 25], ['Offen', 21], ['Geplant', 2], ['Erledigt', 1], ['Verworfen', 1]] as const) {
      expect(card.textContent).toContain(`${label} ${value}`)
    }
    const bar = screen.getByRole('progressbar')
    expect(bar.getAttribute('aria-label')).toBe('Erledigt 1 von 25')
    expect(bar.getAttribute('aria-valuenow')).toBe('4')
    expect(screen.getByTestId('open-campaigns-total').textContent).toBe('Treffer: 24')
  })

  it('filters the cases by the selected action and clears the filter on a second click', () => {
    mockQuery({ data: { data: [item('a')], total: 1, actions: [action], actions_total: 1 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByTestId('open-campaigns-action'))
    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ action_ref: 'SYN-9', page: 1 }))
    fireEvent.click(screen.getByTestId('open-campaigns-action'))
    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ action_ref: undefined }))
  })

  it('shows a hint when the summary is capped and keeps code-less actions non-interactive', () => {
    mockQuery({
      data: { data: [item('a')], total: 1, actions: [{ ...action, external_ref: null }], actions_total: 60 },
      isSuccess: true,
    })

    renderList()

    expect(screen.getByTestId('open-campaigns-action').tagName).toBe('DIV')
    expect(screen.getByText('1 von 60 Aktionen angezeigt. Mit Suche oder Code eingrenzen.')).toBeTruthy()
  })

  it('retrieves done cases through the status filter and labels them', () => {
    mockQuery({ data: { data: [{ ...(item('d') as object), status: 'DONE' } as never], total: 1, actions: [], actions_total: 0 }, isSuccess: true })

    renderList()
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.state), { target: { value: 'DONE' } })

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'DONE', page: 1 }))
    expect(within(screen.getByTestId('open-campaigns-list')).getByText('Erledigt')).toBeTruthy()
  })

  describe('open order of the vehicle', () => {
    const orderLabel = () =>
      deVehicles.openCampaigns.openOrder.replace('{{number}}', 'WO-2026-0009').replace('{{status}}', 'Annahme')

    it('links the open order and adds the campaign to it', async () => {
      mockQuery({ data: { data: [item('a', { open_order: openOrder })], total: 1 }, isSuccess: true })

      renderList()
      expect(screen.getByRole('link', { name: orderLabel() }).getAttribute('href')).toBe('/workshop/orders/order-9')
      fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.addToOrder }))

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith([{ noticeId: 'a', orderId: 'order-9' }]))
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deVehicles.openCampaigns.added))
    })

    it('shows the planned order instead of the add button once the campaign is planned', () => {
      mockQuery({
        data: {
          data: [item('a', { open_order: openOrder, workshop_order_id: 'order-9', workshop_order_number: 'WO-2026-0009' })],
          total: 1,
        },
        isSuccess: true,
      })

      renderList()

      expect(screen.getByRole('link', { name: 'Geplant: Auftrag WO-2026-0009' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: deVehicles.openCampaigns.addToOrder })).toBeNull()
    })

    it('offers no order actions for vehicles without an open order', () => {
      mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

      renderList()

      expect(screen.queryByRole('button', { name: deVehicles.openCampaigns.addToOrder })).toBeNull()
    })

    it('offers no order actions for done cases', () => {
      mockQuery({ data: { data: [item('a', { open_order: openOrder, status: 'DONE' })], total: 1 }, isSuccess: true })

      renderList()

      expect(screen.queryByRole('link', { name: orderLabel() })).toBeNull()
      expect(screen.queryByRole('button', { name: deVehicles.openCampaigns.addToOrder })).toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
    })

    it('adds all selected campaigns in one step', async () => {
      mutateAsync.mockResolvedValue({ added: ['a', 'b'], failed: [] })
      mockQuery({
        data: {
          data: [
            item('a', { open_order: openOrder }),
            item('b', { open_order: { ...openOrder, id: 'order-8' } }),
            item('c'),
          ],
          total: 3,
        },
        isSuccess: true,
      })

      renderList()
      fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.selectAll }))
      fireEvent.click(screen.getByRole('button', { name: 'Markierte hinzufügen (2)' }))

      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith([
          { noticeId: 'a', orderId: 'order-9' },
          { noticeId: 'b', orderId: 'order-8' },
        ]),
      )
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 Aufgaben hinzugefügt.'))
    })

    it('reports a failed add and keeps the row selectable', async () => {
      mutateAsync.mockResolvedValue({ added: [], failed: [{ noticeId: 'a', error: new Error('Already planned') }] })
      mockQuery({ data: { data: [item('a', { open_order: openOrder })], total: 1 }, isSuccess: true })

      renderList()
      fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.addToOrder }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deVehicles.openCampaigns.addFailed))
      expect(toast.success).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: deVehicles.openCampaigns.addToOrder })).toBeTruthy()
    })

    it('hides the order actions for roles without back-office access', () => {
      role.current = 'TECH'
      mockQuery({ data: { data: [item('a', { open_order: openOrder })], total: 1 }, isSuccess: true })

      renderList()

      expect(screen.getByRole('link', { name: orderLabel() })).toBeTruthy()
      expect(screen.queryByRole('button', { name: deVehicles.openCampaigns.addToOrder })).toBeNull()
      expect(screen.queryByRole('button', { name: deVehicles.openCampaigns.selectAll })).toBeNull()
    })
  })
})

describe('OpenCampaignsList contact and appointment (AUT-3661)', () => {
  const contact = {
    id: 'cust-1',
    name: 'Erika Muster',
    phone: '+43 660 1234567',
    email: 'erika@example.test',
    phone_consent_allowed: true,
  }
  const planLink = () => screen.queryByRole('link', { name: deVehicles.dueRowActions.plan })
  const show = (extra: Record<string, unknown>) => {
    mockQuery({ data: { data: [item('a', extra)], total: 1 }, isSuccess: true })
    renderList()
  }

  beforeEach(async () => {
    role.current = 'ADMIN'
    vi.mocked(noticesApi.useResolveOpenNotice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(noticesApi.useAddNoticeTasks).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    await ensureNamespaceLoaded('vehicles')
  })

  it('shows the linked customer, a callable phone and the e-mail', () => {
    show({ customer: contact })

    expect(screen.getByRole('link', { name: contact.name }).getAttribute('href')).toBe('/customers/cust-1')
    expect(screen.getByRole('link', { name: contact.phone }).getAttribute('href')).toBe(`tel:${contact.phone}`)
    expect(screen.getByRole('link', { name: contact.email }).getAttribute('href')).toBe(`mailto:${contact.email}`)
    expect(screen.queryByTestId('customer-no-call-badge')).toBeNull()
  })

  it('marks a number that may not be called and offers no tel link', () => {
    show({ customer: { ...contact, phone_consent_allowed: false } })

    expect(screen.getByTestId('customer-no-call-badge').textContent).toBe(deVehicles.customerContact.noCall)
    expect(screen.queryByRole('link', { name: contact.phone })).toBeNull()
  })

  it('marks a customer who must not be contacted and links neither phone nor e-mail (AUT-3681)', () => {
    show({
      customer: { ...contact, phone_consent_allowed: false },
      customer_hint: { block_level: 'ALL', block_reason: 'Zahlungsausfall', do_not_contact: true },
    })

    screen.getByText('Zahlungsausfall')
    screen.getByText(deVehicles.customerContact.doNotContact)
    expect(screen.queryByRole('link', { name: contact.phone })).toBeNull()
    expect(screen.queryByRole('link', { name: contact.email })).toBeNull()
  })

  it('keeps a safety recall of a blocked customer callable (AUT-3681)', () => {
    show({
      type: 'RECALL',
      customer: contact,
      customer_hint: { block_level: 'ALL', block_reason: null, do_not_contact: false },
    })

    screen.getByTestId('customer-contact-hint')
    expect(screen.getByRole('link', { name: contact.phone }).getAttribute('href')).toBe(`tel:${contact.phone}`)
    expect(screen.queryByText(deVehicles.customerContact.doNotContact)).toBeNull()
  })

  it.each([
    ['RECALL', 1],
    ['CAMPAIGN', 0],
  ])('%s: a further number has %i call links, a campaign consent covers the preferred one only (AUT-4905)', (type, links) => {
    show({ type, customer: { ...contact, further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }] } })
    fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))

    const numbers = within(screen.getByRole('dialog', { name: deCommon.customerPhones.others }))
    expect(numbers.getByText('0316 555123')).toBeInTheDocument()
    expect(numbers.queryAllByRole('link')).toHaveLength(links)
  })

  it('links "Termin planen" to the planner with vehicle, reason and case', () => {
    show({ customer: contact })

    const url = new URL(planLink()?.getAttribute('href') ?? '', 'http://x')
    expect(url.pathname).toBe('/workshop/planner')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      action: 'create',
      vehicleId: 'v-1',
      reason: 'SYN-9 Synthetic campaign a',
      noticeId: 'a',
    })
  })

  it('shows no contact and no appointment for a vehicle without a customer', () => {
    show({ customer: null })

    expect(screen.queryByTestId('open-campaign-contact')).toBeNull()
    expect(planLink()).toBeNull()
  })

  it('offers no second appointment for a planned case', () => {
    show({ customer: contact, workshop_order_id: 'order-9', workshop_order_number: 'WO-2026-0009' })

    expect(planLink()).toBeNull()
  })

  it('offers no appointment to a role that cannot create orders', () => {
    role.current = 'TECH'
    show({ customer: contact })

    expect(planLink()).toBeNull()
  })
})
