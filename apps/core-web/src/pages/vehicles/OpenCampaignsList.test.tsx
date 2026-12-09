import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as useAccessModule from '@/access/use-access'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { deVehicles } from '@/test/de-vehicles'
import OpenCampaignsList from './OpenCampaignsList'

vi.mock('@/api/vehicle-notices')
vi.mock('@/access/use-access')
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

const resolveMutation = vi.fn()

const item = (id: string) =>
  ({
    id,
    type: 'CAMPAIGN',
    title: `Synthetic campaign ${id}`,
    external_ref: 'SYN-9',
    workshop_order_id: null,
    workshop_order_number: null,
    vehicle: { id: 'v-1', make: 'Skoda', model: 'Octavia', plate: 'W-1234' },
  }) as never

function mockQuery(state: Record<string, unknown>) {
  vi.mocked(noticesApi.useOpenVehicleNotices).mockReturnValue({
    data: undefined,
    isError: false,
    isSuccess: false,
    ...state,
  } as never)
}

function renderList(role: FixtureRole = 'SALES') {
  vi.mocked(useAccessModule.useAccess).mockReturnValue(accessForRole(role))
  vi.mocked(noticesApi.useResolveOpenNotice).mockReturnValue({
    mutateAsync: resolveMutation,
    isPending: false,
  } as never)
  return render(
    <MemoryRouter>
      <OpenCampaignsList />
    </MemoryRouter>,
  )
}

describe('OpenCampaignsList', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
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
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.search), {
      target: { value: ' w-12345ab ' },
    })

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

    expect(screen.getByRole('alert').textContent).toBe(deVehicles.openCampaigns.loadFailed)
  })

  it('pages through the list', () => {
    mockQuery({ data: { data: [item('a')], total: 60 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.next }))

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
  })

  it('dismisses a campaign from the row through the dialog with a reason', async () => {
    resolveMutation.mockResolvedValue({})
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.dismiss }))
    expect(resolveMutation).not.toHaveBeenCalled()
    expect(screen.getByTestId('resolve-dialog').textContent).toBe('DISMISSED')
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() =>
      expect(resolveMutation).toHaveBeenCalledWith({
        vehicleId: 'v-1',
        id: 'a',
        data: { status: 'DISMISSED', resolution_reason: 'OTHER_DEALER' },
      }),
    )
  })

  it('shows a toast when resolving fails', async () => {
    resolveMutation.mockRejectedValue(new Error('boom'))
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.dismiss }))
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deVehicles.notices.resolveFailed))
  })

  it('marks the selected campaigns done in one go and reports partial failures', async () => {
    resolveMutation.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('boom'))
    mockQuery({ data: { data: [item('a'), item('b')], total: 2 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('checkbox', { name: deVehicles.openCampaigns.selectAll }))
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
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(deVehicles.openCampaigns.selectRow) }))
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
})
