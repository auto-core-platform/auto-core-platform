import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as useAccessModule from '@/access/use-access'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { deVehicles } from '@/test/de-vehicles'
import { VehicleNoticesSection } from './VehicleNoticesSection'

vi.mock('@/api/vehicle-notices')
vi.mock('@/access/use-access')
vi.mock('@/features/actions/action-confirm-host', () => ({ requestEntityActionConfirm: vi.fn() }))
vi.mock('./NoticeResolveDialog', () => ({
  NoticeResolveDialog: ({
    plannedOrderId,
    onConfirm,
  }: {
    plannedOrderId: string | null
    onConfirm: (orderId: string | null) => void
  }) => (
    <button data-testid='resolve-dialog' onClick={() => onConfirm(plannedOrderId)}>
      resolve:{plannedOrderId ?? 'none'}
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
  vi.mocked(noticesApi.useVehicleNotices).mockReturnValue({ isError: false, isSuccess: false, ...state } as never)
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
    setup('OWNER', { isSuccess: true, data: { data: [notice()], open_count: 1 } })

    expect(screen.getByText('Synthetic campaign')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.markDone }))
    expect(screen.getByTestId('resolve-dialog').textContent).toBe('resolve:none')
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() => expect(resolveMutation).toHaveBeenCalledWith({ id: 'n-1', data: { status: 'DONE', workshop_order_id: null } }))
    expect(toast.success).toHaveBeenCalledWith(deVehicles.notices.resolved)
  })

  it('offers edit only for open remarks and warnings and opens the dialog', () => {
    setup('ADMIN', {
      isSuccess: true,
      data: { data: [notice({ id: 'n-2', type: 'REMARK', title: 'Remark' })], open_count: 1 },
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
    setup('TECH', { isSuccess: true, data: { data: [notice()], open_count: 1 } })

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
    setup('OWNER', { isSuccess: true, data: { data: [notice()], open_count: 1 } })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.dismiss }))
    vi.mocked(requestEntityActionConfirm).mock.calls[0]![0].onConfirm()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deVehicles.notices.resolveFailed))
  })

  it('asks for confirmation before dismissing and sends no order', async () => {
    resolveMutation.mockResolvedValue({})
    setup('OWNER', { isSuccess: true, data: { data: [notice()], open_count: 1 } })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.dismiss }))
    expect(resolveMutation).not.toHaveBeenCalled()
    expect(vi.mocked(requestEntityActionConfirm).mock.calls[0]![0].title).toBe(deVehicles.notices.dismissConfirmTitle)
    vi.mocked(requestEntityActionConfirm).mock.calls[0]![0].onConfirm()

    await waitFor(() => expect(resolveMutation).toHaveBeenCalledWith({ id: 'n-1', data: { status: 'DISMISSED' } }))
  })

  it('pre-selects the planned order and sends it when the campaign is marked done', async () => {
    resolveMutation.mockResolvedValue({})
    setup('OWNER', {
      isSuccess: true,
      data: { data: [notice({ workshop_order_id: 'order-7' })], open_count: 1 },
    })

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.markDone }))
    expect(screen.getByTestId('resolve-dialog').textContent).toBe('resolve:order-7')
    fireEvent.click(screen.getByTestId('resolve-dialog'))

    await waitFor(() =>
      expect(resolveMutation).toHaveBeenCalledWith({ id: 'n-1', data: { status: 'DONE', workshop_order_id: 'order-7' } }),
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
      data: { data: [notice({ id: 'n-2', type: 'REMARK', title: 'Remark' })], open_count: 1 },
    } as never)
    vi.mocked(noticesApi.useResolveVehicleNotice).mockReturnValue({ mutateAsync: resolveMutation, isPending: false } as never)
    render(
      <MemoryRouter initialEntries={[`/vehicles/v-1?action=${actionId}`]}>
        <VehicleNoticesSection vehicleId='v-1' />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('notice-dialog').textContent).toBe(expected)
  })
})
