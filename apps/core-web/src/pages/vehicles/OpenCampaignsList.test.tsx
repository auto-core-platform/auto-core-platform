import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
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

const openOrder = { id: 'order-9', order_number: 'WO-2026-0009', status: 'INTAKE' }
const item = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    type: 'CAMPAIGN',
    title: `Synthetic campaign ${id}`,
    external_ref: 'SYN-9',
    workshop_order_id: null,
    workshop_order_number: null,
    open_order: null,
    vehicle: { id: 'v-1', make: 'Skoda', model: 'Octavia', plate: 'W-1234' },
    ...extra,
  }) as never

function mockQuery(state: Record<string, unknown>) {
  vi.mocked(noticesApi.useOpenVehicleNotices).mockReturnValue({
    data: undefined,
    isError: false,
    isSuccess: false,
    isPending: false,
    refetch: vi.fn(),
    ...state,
  } as never)
}

function renderList() {
  return render(
    <MemoryRouter>
      <OpenCampaignsList />
    </MemoryRouter>,
  )
}

const mutateAsync = vi.fn()

describe('OpenCampaignsList', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    role.current = 'ADMIN'
    mutateAsync.mockResolvedValue({ added: ['a'], failed: [] })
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

  it('passes the campaign code and make filters to the query', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.code), { target: { value: ' SYN-9 ' } })
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.make), { target: { value: 'Skoda' } })

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(
      expect.objectContaining({ external_ref: 'SYN-9', make: 'Skoda', page: 1 }),
    )
  })

  it('passes the trimmed search together with code and make and resets to page 1', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.code), { target: { value: 'SYN-9' } })
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.make), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.search), { target: { value: ' w-12345ab ' } })

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'w-12345ab', external_ref: 'SYN-9', make: 'Skoda', page: 1 }),
    )
  })

  it('shows the empty state', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()

    expect(screen.getByText(deVehicles.openCampaigns.empty).textContent).toBe(deVehicles.openCampaigns.empty)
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
      expect(screen.queryByRole('checkbox')).toBeNull()
    })

    it('offers no order actions for vehicles without an open order', () => {
      mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

      renderList()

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
