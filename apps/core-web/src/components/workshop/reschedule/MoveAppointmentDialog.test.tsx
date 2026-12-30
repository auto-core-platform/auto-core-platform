import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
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

const bookingOfTarget = {
  orderId: '1',
  bayId: 'bay-1',
  occupancyKind: 'BOOKING',
  scheduledStartAt: target.startIso,
  scheduledEndAt: target.endIso,
}

function mockPlanner(bayActive: boolean, extra: { bays?: unknown[]; bookings?: unknown[] } = {}) {
  vi.mocked(workshopApi.useWorkshopPlanner).mockReturnValue({
    isError: false,
    data: {
      bays: [{ id: 'bay-1', name: 'Bay 01', isActive: bayActive }],
      openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '07:00', closeTime: '17:00' })),
      holidays: [],
      employeesAway: [],
      bookings: [],
      onlineRequests: [],
      ...extra,
    },
  } as never)
}

function renderDialog(onClose = vi.fn(), onMoved = vi.fn()) {
  const dialog = (shown: typeof target) => (
    <MemoryRouter>
      <MoveAppointmentDialog target={shown} timezone="Europe/Vienna" onClose={onClose} onMoved={onMoved} />
    </MemoryRouter>
  )
  const view = render(dialog(target))
  // A later start the same day: something changed, and it lies after the fixed clock.
  fireEvent.change(screen.getByLabelText(/Beginn/), { target: { value: '10:00' } })
  return (shown: typeof target) => view.rerender(dialog(shown))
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

  it.each([
    ['time', 'Bringzeit', '800'],
    ['date', 'Bringdatum', '31.02.2027'],
  ])('AUT-4622: blocks the move while the bring %s cannot be read, until the customer waits', (_field, label, text) => {
    mockPlanner(true)
    renderDialog()
    const input = screen.getByLabelText(label)
    fireEvent.change(input, { target: { value: text } })
    fireEvent.blur(input)
    expect(screen.getByTestId('move-save')).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Datum und Uhrzeit eingeben')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kunde wartet' }))
    expect(screen.getByTestId('move-save')).toBeEnabled()
  })

  it('AUT-4141: WHEN the order needs another bay kind THEN the dialog warns, switches in one click and still saves', () => {
    mockPlanner(true, {
      bays: [
        { id: 'bay-1', name: 'Bay 01', isActive: true, kind: 'LIFT' },
        { id: 'bay-2', name: 'Achse', isActive: true, kind: 'ALIGNMENT' },
      ],
      bookings: [{ ...bookingOfTarget, bayRequirement: { kind: 'ALIGNMENT', typeName: 'Achsvermessung' } }],
    })
    renderDialog()
    expect(screen.getByTestId('planner-bay-fit')).toHaveTextContent('Achsvermessung braucht den Achsmessstand')
    expect(screen.getByTestId('move-save')).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Zum passenden Platz wechseln' }))

    expect(screen.queryByTestId('planner-bay-fit')).not.toBeInTheDocument()
    expect(screen.getByTestId('move-bay')).toHaveTextContent('Achse')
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

  it('AUT-4121: sends the appointment seen when it opened, not one reloaded meanwhile', () => {
    mockPlanner(true)
    mutateAsync.mockResolvedValue({})
    const reload = renderDialog()
    reload({ ...target, bayId: 'bay-2', startIso: '2027-01-14T14:00:00.000Z', endIso: '2027-01-14T16:00:00.000Z' })
    fireEvent.click(screen.getByTestId('move-save'))
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedBayId: 'bay-1',
        expectedScheduledStartAt: target.startIso,
        expectedScheduledEndAt: target.endIso,
      }),
    )
  })

  it('AUT-4121: names the current appointment and closes when a colleague moved it first', async () => {
    mockPlanner(true)
    mutateAsync.mockRejectedValue(
      createHttpError('stale', 409, {
        code: 'WORKSHOP_SCHEDULE_CHANGED',
        orderNumber: 'WO-1',
        bayId: 'bay-1',
        startAt: '2027-01-14T14:00:00.000Z',
        endAt: '2027-01-14T16:00:00.000Z',
      }),
    )
    const onClose = vi.fn()
    const onMoved = vi.fn()
    renderDialog(onClose, onMoved)
    fireEvent.click(screen.getByTestId('move-save'))
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/^Inzwischen auf Bay 01, .*14\. Jän?\.? 2027 15:00–17:00 verschoben$/),
    )
    expect(onMoved).not.toHaveBeenCalled()
  })
})
