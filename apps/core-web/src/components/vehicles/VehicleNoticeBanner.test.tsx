import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as useAccessModule from '@/access/use-access'
import { accessForRole } from '@/access/test-access'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { VehicleNoticeBanner } from './VehicleNoticeBanner'

vi.mock('@/api/vehicle-notices')
vi.mock('@/access/use-access')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const notice = (overrides: Partial<noticesApi.VehicleNotice> = {}) =>
  ({
    id: 'n-1',
    vehicle_id: 'v-1',
    type: 'CAMPAIGN',
    title: 'Synthetic airbag campaign',
    body: null,
    status: 'OPEN',
    external_ref: 'SYN-1',
    workshop_order_id: null,
    ...overrides,
  }) as noticesApi.VehicleNotice

function mockNotices(data: noticesApi.VehicleNotice[]) {
  vi.mocked(noticesApi.useVehicleNotices).mockReturnValue({ data: { data, open_count: data.length } } as never)
}

const mutateAsync = vi.fn()

describe('VehicleNoticeBanner', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.mocked(useAccessModule.useAccess).mockReturnValue(accessForRole('SALES'))
    await ensureNamespaceLoaded('workshop')
    vi.mocked(noticesApi.useAddNoticeTask).mockReturnValue({ mutateAsync, isPending: false } as never)
  })
  afterEach(cleanup)

  it('lists the open campaigns and warnings of the vehicle', () => {
    mockNotices([notice(), notice({ id: 'n-2', type: 'WARNING', title: 'Do not test drive', external_ref: null })])

    render(<VehicleNoticeBanner vehicleId='v-1' />)

    expect(screen.getByText(deWorkshop.vehicleNotices.title_other.replace('{{count}}', '2'))).toBeTruthy()
    expect(screen.getByText('Synthetic airbag campaign')).toBeTruthy()
    expect(screen.getByText('Do not test drive')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('renders nothing when the vehicle has no open notices (empty state)', () => {
    mockNotices([notice({ type: 'REMARK' })])

    const { container } = render(<VehicleNoticeBanner vehicleId='v-1' />)

    expect(container.innerHTML).toBe('')
  })

  it('adds the campaign task on the order with a 44px button', async () => {
    mockNotices([notice()])
    mutateAsync.mockResolvedValue({ id: 't-1' })

    render(<VehicleNoticeBanner vehicleId='v-1' orderId='o-1' />)
    const button = screen.getByRole('button', { name: deWorkshop.vehicleNotices.addTask })
    expect(button.className).toContain('min-h-11')
    fireEvent.click(button)

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith('n-1'))
    expect(toast.success).toHaveBeenCalledWith(deWorkshop.vehicleNotices.taskAddedToast)
  })

  it('shows the error when adding the task fails', async () => {
    mockNotices([notice()])
    mutateAsync.mockRejectedValue(new Error('boom'))

    render(<VehicleNoticeBanner vehicleId='v-1' orderId='o-1' />)
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.vehicleNotices.addTask }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deWorkshop.vehicleNotices.taskFailed))
  })

  it('marks notices already planned on this or another order instead of offering the action', () => {
    mockNotices([
      notice({ id: 'n-1', workshop_order_id: 'o-1' }),
      notice({ id: 'n-2', title: 'Other', workshop_order_id: 'o-9' }),
    ])

    render(<VehicleNoticeBanner vehicleId='v-1' orderId='o-1' />)

    expect(screen.getByText(deWorkshop.vehicleNotices.taskAdded)).toBeTruthy()
    expect(screen.getByText(deWorkshop.vehicleNotices.plannedElsewhere)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows the warning without the add button to a mechanic', () => {
    vi.mocked(useAccessModule.useAccess).mockReturnValue(accessForRole('TECH'))
    mockNotices([notice()])

    render(<VehicleNoticeBanner vehicleId='v-1' orderId='o-1' />)

    expect(screen.getByText('Synthetic airbag campaign')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers the task checkbox before the order exists and reports toggles (AUT-1793)', () => {
    mockNotices([notice({ id: 'n-1', type: 'RECALL' }), notice({ id: 'n-2', title: 'Other' })])
    const onToggle = vi.fn()

    render(
      <VehicleNoticeBanner
        vehicleId='v-1'
        taskSelection={{ candidateIds: new Set(['n-1']), isChecked: (id) => id === 'n-1', onToggle }}
      />,
    )
    const boxes = screen.getAllByRole('checkbox', { name: deWorkshop.vehicleNotices.takeAsTask })

    expect(boxes).toHaveLength(1)
    expect(boxes[0]?.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(boxes[0] as HTMLElement)
    expect(onToggle).toHaveBeenCalledWith('n-1')
  })
})
