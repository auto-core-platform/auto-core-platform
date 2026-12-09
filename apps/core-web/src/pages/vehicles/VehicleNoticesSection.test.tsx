import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as useAccessModule from '@/access/use-access'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import deEnums from '../../../../../locales/de/enums.json' with { type: 'json' }
import { deVehicles } from '@/test/de-vehicles'
import { VehicleNoticesSection } from './VehicleNoticesSection'

vi.mock('@/api/vehicle-notices')
vi.mock('@/access/use-access')
vi.mock('./NoticeResolveDialog', () => ({
  NoticeResolveDialog: ({
    status,
    plannedOrderId,
    onConfirm,
  }: {
    status: string
    plannedOrderId: string | null
    onConfirm: (result: { orderId: string | null; reason?: string; note?: string }) => void
  }) => (
    <button
      data-testid='resolve-dialog'
      onClick={() =>
        onConfirm(
          status === 'DISMISSED' || !plannedOrderId
            ? { orderId: null, reason: 'OTHER_DEALER', note: 'Händler X' }
            : { orderId: plannedOrderId },
        )
      }
    >
      {status}:{plannedOrderId ?? 'none'}
    </button>
  ),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('./VehicleNoticeDialog', () => ({
  VehicleNoticeDialog: ({ open, notice }: { open: boolean; notice: { id: string } | null }) =>
    open ? <div data-testid='notice-dialog'>{notice ? `edit:${notice.id}` : 'create'}</div> : null,
}))

const notice = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'n-1',
    type: 'CAMPAIGN',
    title: 'Synthetic campaign',
    body: null,
    status: 'OPEN',
    external_ref: 'SYN-1',
    due_date: null,
    resolved_at: null,
    workshop_order_id: null,
    workshop_order_number: null,
    ...overrides,
  }) as never

const resolveMutation = vi.fn()

function setup(role: FixtureRole, state: Record<string, unknown>) {
  vi.mocked(useAccessModule.useAccess).mockReturnValue(accessForRole(role))
  vi.mocked(noticesApi.useVehicleNotices).mockReturnValue({
    isError: false,
    isSuccess: false,
    ...state,
  } as never)
  vi.mocked(noticesApi.useResolveVehicleNotice).mockReturnValue({
    mutateAsync: resolveMutation,
    isPending: false,
  } as never)
  return render(
    <MemoryRouter>
      <VehicleNoticesSection vehicleId='v-1' />
    </MemoryRouter>,
  )
}

describe('VehicleNoticesSection', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await ensureNamespaceLoaded('vehicles')
  })
  afterEach(cleanup)

  it('lists the notices and lets a manager mark a campaign done', async () => {
    resolveMutation.mockResolvedValue({})
    setup('OWNER', {
      isSuccess: true,
      data: { data: [notice()], open_count: 1 },
    })

    expect(screen.getByText('Synthetic campaign')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.markDone }))
    expect(screen.getByTestId('resolve-dialog').textContent).toBe('DONE:none')
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() =>
      expect(resolveMutation).toHaveBeenCalledWith({
        id: 'n-1',
        data: {
          status: 'DONE',
          workshop_order_id: null,
          resolution_reason: 'OTHER_DEALER',
          resolution_note: 'Händler X',
        },
      }),
    )
    expect(toast.success).toHaveBeenCalledWith(deVehicles.notices.resolved)
  })

  it('offers edit only for open remarks and warnings and opens the dialog', () => {
    setup('ADMIN', {
      isSuccess: true,
      data: {
        data: [notice({ id: 'n-2', type: 'REMARK', title: 'Remark' })],
        open_count: 1,
      },
    })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.edit }))

    expect(screen.getByTestId('notice-dialog').textContent).toBe('edit:n-2')
    expect(screen.queryByRole('button', { name: deVehicles.notices.markDone })).toBeNull()
  })

  it('opens the create dialog from the add button', () => {
    setup('SALES', { isSuccess: true, data: { data: [], open_count: 0 } })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.add }))

    expect(screen.getByTestId('notice-dialog').textContent).toBe('create')
  })

  it('hides every write action from roles that cannot manage notices', () => {
    setup('TECH', {
      isSuccess: true,
      data: { data: [notice()], open_count: 1 },
    })

    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows the empty state', () => {
    setup('OWNER', { isSuccess: true, data: { data: [], open_count: 0 } })

    expect(screen.getByText(deVehicles.notices.empty).textContent).toBe(deVehicles.notices.empty)
  })

  it('shows the error state', () => {
    setup('OWNER', { isError: true })

    expect(screen.getByRole('alert').textContent).toBe(deVehicles.notices.loadFailed)
  })

  it('shows a toast when resolving fails', async () => {
    resolveMutation.mockRejectedValue(new Error('boom'))
    setup('OWNER', {
      isSuccess: true,
      data: { data: [notice()], open_count: 1 },
    })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.dismiss }))
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deVehicles.notices.resolveFailed))
  })

  it('opens the reason dialog for dismissing and sends reason and note without an order', async () => {
    resolveMutation.mockResolvedValue({})
    setup('OWNER', {
      isSuccess: true,
      data: { data: [notice()], open_count: 1 },
    })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.dismiss }))
    expect(resolveMutation).not.toHaveBeenCalled()
    expect(screen.getByTestId('resolve-dialog').textContent).toBe('DISMISSED:none')
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() =>
      expect(resolveMutation).toHaveBeenCalledWith({
        id: 'n-1',
        data: {
          status: 'DISMISSED',
          resolution_reason: 'OTHER_DEALER',
          resolution_note: 'Händler X',
        },
      }),
    )
  })

  it('sends the reason when marking done without an order', async () => {
    resolveMutation.mockResolvedValue({})
    setup('OWNER', {
      isSuccess: true,
      data: { data: [notice()], open_count: 1 },
    })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.markDone }))
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() =>
      expect(resolveMutation).toHaveBeenCalledWith({
        id: 'n-1',
        data: {
          status: 'DONE',
          workshop_order_id: null,
          resolution_reason: 'OTHER_DEALER',
          resolution_note: 'Händler X',
        },
      }),
    )
  })

  it('shows reason and note of a closed notice', () => {
    setup('OWNER', {
      isSuccess: true,
      data: {
        data: [
          notice({
            status: 'DISMISSED',
            resolution_reason: 'VEHICLE_SOLD',
            resolution_note: 'Export nach DE',
          }),
        ],
        open_count: 0,
      },
    })

    expect(screen.getByText(deEnums.vehicleNoticeResolutionReason.VEHICLE_SOLD).textContent).toBe(
      deEnums.vehicleNoticeResolutionReason.VEHICLE_SOLD,
    )
    expect(screen.getByText('Export nach DE').textContent).toBe('Export nach DE')
  })

  it('pre-selects the planned order and sends it when the campaign is marked done', async () => {
    resolveMutation.mockResolvedValue({})
    setup('OWNER', {
      isSuccess: true,
      data: { data: [notice({ workshop_order_id: 'order-7' })], open_count: 1 },
    })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.markDone }))
    expect(screen.getByTestId('resolve-dialog').textContent).toBe('DONE:order-7')
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() =>
      expect(resolveMutation).toHaveBeenCalledWith({
        id: 'n-1',
        data: { status: 'DONE', workshop_order_id: 'order-7' },
      }),
    )
  })

  it.each([
    ['vehicle.noticeAdd', 'create'],
    ['vehicle.noticeEdit.n2', 'edit:n-2'],
  ])('opens the dialog for the Cmd+K link %s', (actionId, expected) => {
    vi.mocked(useAccessModule.useAccess).mockReturnValue(accessForRole('OWNER'))
    vi.mocked(noticesApi.useVehicleNotices).mockReturnValue({
      isError: false,
      isSuccess: true,
      data: {
        data: [notice({ id: 'n-2', type: 'REMARK', title: 'Remark' })],
        open_count: 1,
      },
    } as never)
    vi.mocked(noticesApi.useResolveVehicleNotice).mockReturnValue({
      mutateAsync: resolveMutation,
      isPending: false,
    } as never)
    render(
      <MemoryRouter initialEntries={[`/vehicles/v-1?action=${actionId}`]}>
        <VehicleNoticesSection vehicleId='v-1' />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('notice-dialog').textContent).toBe(expected)
  })

  it('opens the reason dialog for the Cmd+K dismiss link', () => {
    vi.mocked(useAccessModule.useAccess).mockReturnValue(accessForRole('OWNER'))
    vi.mocked(noticesApi.useVehicleNotices).mockReturnValue({
      isError: false,
      isSuccess: true,
      data: { data: [notice({ id: 'n-2' })], open_count: 1 },
    } as never)
    vi.mocked(noticesApi.useResolveVehicleNotice).mockReturnValue({
      mutateAsync: resolveMutation,
      isPending: false,
    } as never)
    render(
      <MemoryRouter initialEntries={['/vehicles/v-1?action=vehicle.noticeDismiss.n2']}>
        <VehicleNoticesSection vehicleId='v-1' />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('resolve-dialog').textContent).toBe('DISMISSED:none')
  })
})
