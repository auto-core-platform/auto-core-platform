import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'

import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { LeavePendingRequests } from './LeavePendingRequests'
import type { EmployeeRemainingLeave } from './TeamLeaveRest'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  usePendingLeave: vi.fn(),
  useLeaveSettings: vi.fn(),
  useUpdateLeaveSettings: vi.fn(),
  useDecideLeave: vi.fn(),
  useManagerLeaveNotices: vi.fn(),
  useMarkManagerLeaveNoticeRead: vi.fn(),
  useTeamLeave: vi.fn(),
  useLeavePreview: vi.fn(),
  usePlannerBookingsResult: vi.fn(),
  useSiteDirectory: vi.fn(),
}))

vi.mock('@/api/hr', () => mocks)
vi.mock('@/api/sites', () => ({ useSiteDirectory: mocks.useSiteDirectory }))
vi.mock('./usePlannerBookings', () => ({ usePlannerBookingsResult: mocks.usePlannerBookingsResult }))
// AUT-2866: the site scope note is covered by SiteScopeNote.test.tsx.
vi.mock('@/features/site-scope/SiteScopeNote', () => ({ SiteScopeNote: () => null, ListSiteScopeNote: () => null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const request = {
  leaveType: 'VACATION',
  id: 'leave-1',
  employeeId: 'emp-1',
  startOn: '2099-12-09',
  endOn: '2099-12-11',
  status: 'REQUESTED',
  minutesCharged: 1440,
  note: 'Familie',
  employee: { id: 'emp-1', name: 'Sabine Verkauf', role: 'SALES' },
}

const colleague = (name: string, status: string, startOn = '2099-12-10', endOn = '2099-12-10') => ({
  ...request,
  id: `leave-${name}`,
  employeeId: `emp-${name}`,
  startOn,
  endOn,
  status,
  employee: { id: `emp-${name}`, name, role: 'MECHANIC' },
})

const booking = {
  orderId: 'order-61',
  orderNumber: 'WO-2099-0061',
  occupancyKind: 'BOOKING',
  mechanicId: 'emp-1',
  mechanicName: 'Sabine Verkauf',
  scheduledStartAt: '2099-12-10T07:00:00.000Z',
}

function View({
  remaining,
  onShowPeriod = () => {},
  employeesLoading = false,
}: {
  remaining?: EmployeeRemainingLeave
  employeesLoading?: boolean
  onShowPeriod?: (startOn: string) => void
}) {
  return (
    <MemoryRouter>
      <LeavePendingRequests
        averageWorkdayMinutes={() => 480}
        remainingLeave={() => remaining}
        timezone='Europe/Vienna'
        employeesLoading={employeesLoading}
        onShowPeriod={onShowPeriod}
      />
      <EntityActionConfirmHost />
    </MemoryRouter>
  )
}

describe('LeavePendingRequests', () => {
  const decide = vi.fn()
  const updateSettings = vi.fn()
  const markNoticeRead = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    decide.mockResolvedValue({})
    updateSettings.mockResolvedValue({ requiresApproval: true })
    mocks.usePendingLeave.mockReturnValue({ data: [request] })
    mocks.useLeaveSettings.mockReturnValue({ data: { requiresApproval: true }, isLoading: false })
    mocks.useUpdateLeaveSettings.mockReturnValue({ mutateAsync: updateSettings, isPending: false })
    mocks.useDecideLeave.mockReturnValue({ mutateAsync: decide, isPending: false })
    mocks.useManagerLeaveNotices.mockReturnValue({ data: [] })
    mocks.useMarkManagerLeaveNoticeRead.mockReturnValue({ mutate: markNoticeRead, isPending: false })
    mocks.useTeamLeave.mockReturnValue({ data: [request], isError: false })
    mocks.useLeavePreview.mockReturnValue({ data: undefined, isError: false })
    mocks.usePlannerBookingsResult.mockReturnValue({ bookings: [], isError: false })
    mocks.useSiteDirectory.mockReturnValue({ data: [{ id: 'site-a' }], isError: false })
  })
  afterEach(cleanup)

  it('AUT-3085: shows an error with retry instead of hiding the section when open requests fail', () => {
    const refetch = vi.fn()
    mocks.usePendingLeave.mockReturnValue({ data: undefined, isError: true, error: new Error('boom'), refetch })
    render(<View />)

    const alert = screen.getByTestId('leave-load-error-pending')
    expect(alert).toHaveTextContent('Offene Anträge konnten nicht geladen werden')
    expect(screen.getByLabelText('Urlaub braucht Freigabe')).toBeInTheDocument()
    fireEvent.click(within(alert).getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('shows approved and requested absences apart, planned orders with planner link and the rest after approval', () => {
    mocks.useTeamLeave.mockReturnValue({
      data: [
        request,
        colleague('Stefan Wallner', 'BOOKED'),
        colleague('Florian Brandl', 'BOOKED'),
        colleague('Anna Offen', 'REQUESTED'),
        colleague('Nora Storno', 'CANCELLED'),
        colleague('Paul Später', 'BOOKED', '2099-12-20', '2099-12-21'),
      ],
      isError: false,
    })
    mocks.usePlannerBookingsResult.mockReturnValue({ bookings: [booking], isError: false })
    render(<View remaining={{ minutes: 9360, year: 2099 }} />)

    const details = screen.getByTestId('leave-pending-details-leave-1')
    expect(within(details).getByText('Gleichzeitig weg: Florian Brandl, Stefan Wallner')).toBeTruthy()
    expect(within(details).getByText('Ebenfalls beantragt: Anna Offen')).toBeTruthy()
    expect(details.textContent).not.toMatch(/Nora|Paul/)
    expect(within(details).getByText('1 geplanter Auftrag')).toBeTruthy()
    expect(within(details).getByRole('link', { name: /WO-2099-0061/ }).getAttribute('href')).toBe(
      '/workshop/planner?date=2099-12-10',
    )
    expect(within(details).getByText('Rest danach: 19,5 Tage')).toBeTruthy()
    expect(mocks.useTeamLeave).toHaveBeenCalledWith('2099-12-09', '2099-12-11')
    expect(mocks.useLeavePreview).toHaveBeenLastCalledWith(expect.anything(), false)
  })

  it('says so when nobody else is away and no order is planned', () => {
    render(<View remaining={{ minutes: 9360, year: 2099 }} />)
    expect(screen.getByTestId('leave-pending-details-leave-1').textContent).toBe(
      'Sonst niemand wegKeine Aufträge geplantRest danach: 19,5 Tage',
    )
  })

  it.each([
    ['several sites', { data: [{ id: 'site-a' }, { id: 'site-b' }], isError: false }],
    ['a failed site list', { data: undefined, isError: true }],
  ])('limits the order statement to the active site with %s', (_case, directory) => {
    mocks.useSiteDirectory.mockReturnValue(directory)
    const { unmount } = render(<View />)
    expect(screen.getByText('Keine Aufträge an diesem Standort')).toBeTruthy()
    expect(screen.queryByText('Keine Aufträge geplant')).toBeNull()
    unmount()

    mocks.usePlannerBookingsResult.mockReturnValue({ bookings: [booking], isError: false })
    render(<View />)
    expect(screen.getByText('1 geplanter Auftrag an diesem Standort')).toBeTruthy()
  })

  it('makes no order statement while the site list loads', () => {
    mocks.useSiteDirectory.mockReturnValue({ data: undefined, isError: false })
    render(<View />)
    expect(screen.queryByText(/Aufträge/)).toBeNull()
  })

  it('asks no preview while the employee list loads', () => {
    render(<View employeesLoading />)
    expect(mocks.useLeavePreview).toHaveBeenCalled()
    expect(mocks.useLeavePreview.mock.calls.every(([, enabled]) => enabled === false)).toBe(true)
    expect(screen.queryByText(/Rest danach/)).toBeNull()
  })

  it('takes the rest of another year from the preview', () => {
    mocks.useLeavePreview.mockReturnValue({ data: { parts: [{ year: 2099, remainingBeforeMinutes: 4800 }] }, isError: false })
    render(<View remaining={{ minutes: 9360, year: 2098 }} />)
    expect(screen.getByText('Rest danach: 10 Tage')).toBeTruthy()
    expect(mocks.useLeavePreview).toHaveBeenLastCalledWith(
      { employeeId: 'emp-1', startOn: '2099-12-09', endOn: '2099-12-11', dayPart: undefined },
      true,
    )
  })

  it('says what could not be loaded and still allows the decision', async () => {
    mocks.useTeamLeave.mockReturnValue({ data: undefined, isError: true })
    mocks.usePlannerBookingsResult.mockReturnValue({ bookings: null, isError: true })
    mocks.useLeavePreview.mockReturnValue({ data: undefined, isError: true })
    render(<View />)
    expect(screen.getByText('Abwesenheiten nicht geladen')).toBeTruthy()
    expect(screen.getByText('Aufträge nicht geladen')).toBeTruthy()
    expect(screen.getByText('Rest nicht geladen')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Genehmigen' }))
    await waitFor(() => expect(decide).toHaveBeenCalledWith({ id: 'leave-1', decision: 'approve' }))
  })

  it('asks the calendar to show the start of the period', () => {
    const onShowPeriod = vi.fn()
    render(<View onShowPeriod={onShowPeriod} />)
    fireEvent.click(screen.getByRole('button', { name: '09.12.2099–11.12.2099 im Teamkalender zeigen' }))
    expect(onShowPeriod).toHaveBeenCalledWith('2099-12-09')
  })

  it('lists open requests with a count and approves one', async () => {
    render(<View />)
    expect(screen.getByRole('heading', { name: '1 offener Antrag' })).toBeTruthy()
    const row = screen.getByTestId('leave-pending-leave-1')
    expect(within(row).getByText('Sabine Verkauf')).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Genehmigen' }))
    await waitFor(() => expect(decide).toHaveBeenCalledWith({ id: 'leave-1', decision: 'approve' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Antrag genehmigt'))
  })

  it('requires a reason to reject and sends it', async () => {
    render(<View />)
    fireEvent.click(screen.getByRole('button', { name: 'Ablehnen' }))
    const dialog = await screen.findByRole('alertdialog')
    const confirm = within(dialog).getByRole('button', { name: 'Ablehnen' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('Grund'), { target: { value: '  Besetzung Werkstatt ' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith({ id: 'leave-1', decision: 'reject', reason: 'Besetzung Werkstatt' }),
    )
  })

  it('shows neither count nor empty sentence without open requests, only the setting', () => {
    mocks.usePendingLeave.mockReturnValue({ data: [] })
    render(<View />)
    expect(screen.queryByTestId('leave-pending-list')).toBeNull()
    expect(screen.queryByText(/offene/)).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Urlaub braucht Freigabe' })).toBeTruthy()
  })

  it('toasts the server message when the decision fails', async () => {
    decide.mockRejectedValue(new Error('boom'))
    render(<View />)
    fireEvent.click(screen.getByRole('button', { name: 'Genehmigen' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Entscheidung fehlgeschlagen'))
  })

  it('saves the tenant setting from the checkbox', async () => {
    render(<View />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Urlaub braucht Freigabe' }))
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ requiresApproval: false }))
  })

  it('publishes hrLeave.noticeDismiss to Cmd+K for mounted manager notices', () => {
    mocks.usePendingLeave.mockReturnValue({ data: [] })
    mocks.useManagerLeaveNotices.mockReturnValue({
      data: [
        {
          id: 'notice-1',
          leaveRequestId: 'leave-1',
          employeeId: 'emp-1',
          employeeName: 'Lukas Hofer',
          scope: 'MANAGER',
          kind: 'CANCELLED_BY_EMPLOYEE',
          startOn: '2099-12-09',
          endOn: '2099-12-11',
          reason: 'Plan geändert',
          createdAt: '2099-12-01T10:00:00.000Z',
        },
      ],
    })

    render(<View />)
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'hr_leave', id: 'notice-1' }))
    expect(palette.result.current.map((item) => item.id)).toContain('hrLeave.noticeDismiss')
    palette.result.current.find((item) => item.id === 'hrLeave.noticeDismiss')?.onSelect()
    expect(markNoticeRead).toHaveBeenCalledWith('notice-1', expect.any(Object))
  })
})
