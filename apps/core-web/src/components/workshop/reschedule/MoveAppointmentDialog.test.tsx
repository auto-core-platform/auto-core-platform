import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { createHttpError } from '@/lib/error-utils'
import { accessForRole } from '@/access/test-access'
import { MoveAppointmentDialog } from './MoveAppointmentDialog'

vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const mutateAsync = vi.fn()
const target = {
  orderId: '1',
  orderNumber: 'WO-1',
  status: 'SCHEDULED',
  bayId: 'bay-1',
  mechanicId: null,
  mechanicName: null,
  startIso: '2027-01-12T07:00:00.000Z',
  endIso: '2027-01-12T08:00:00.000Z',
  customerName: null,
}

function mockPlanner(bayActive: boolean) {
  vi.mocked(workshopApi.useWorkshopPlanner).mockReturnValue({
    isError: false,
    data: {
      bays: [{ id: 'bay-1', name: 'Bay 01', isActive: bayActive }],
      openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '07:00', closeTime: '17:00' })),
      holidays: [],
      employeesAway: [],
      bookings: [],
      onlineRequests: [],
    },
  } as never)
}

function renderDialog() {
  render(
    <MemoryRouter>
      <MoveAppointmentDialog target={target} timezone="Europe/Vienna" onClose={vi.fn()} onMoved={vi.fn()} />
    </MemoryRouter>,
  )
  // A later start the same day: something changed, and it lies after the fixed clock.
  fireEvent.change(screen.getByLabelText(/Beginn/), { target: { value: '10:00' } })
}

describe('MoveAppointmentDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-20T09:00:00.000Z'))
    vi.clearAllMocks()
    vi.mocked(workshopApi.useUpdateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)
    vi.mocked(workshopApi.useWorkshopResources).mockReturnValue({ data: { mechanics: [], bays: [] } } as never)
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('blocks a move on a deactivated bay and names the bay', () => {
    mockPlanner(false)
    renderDialog()
    expect(screen.getByTestId('move-save')).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Arbeitsplatz wählen')
    expect(screen.getByTestId('move-bay')).toHaveTextContent('Bay 01 (deaktiviert)')
  })

  it('shows the localized reason of a coded refusal', async () => {
    mockPlanner(true)
    mutateAsync.mockRejectedValue(
      createHttpError('held', 409, { code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS' }),
    )
    renderDialog()
    fireEvent.click(screen.getByTestId('move-save'))
    expect(await screen.findByTestId('move-error')).toHaveTextContent(
      'Dieser Arbeitsplatz ist durch eine Online-Anfrage reserviert.',
    )
  })
})
