import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { accessForRole as AccessForRole } from '@/access/test-access'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { registerGermanUiForTests } from '@/test/german-ui'
import { MyAttendanceRequests } from './MyAttendanceRequests'
import { PendingAttendanceRequests } from './PendingAttendanceRequests'

registerGermanUiForTests()

const state = vi.hoisted(() => ({
  role: 'TECH',
  mine: [] as unknown[],
  pending: [] as unknown[],
  entries: [] as unknown[],
  create: vi.fn(),
  decide: vi.fn(),
}))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role as Parameters<typeof AccessForRole>[0]) }
})
vi.mock('@/api/hr-attendance-requests', () => ({
  useMyAttendanceRequests: () => ({ data: state.mine }),
  usePendingAttendanceRequests: () => ({ data: state.pending }),
  useMyAttendanceEntries: () => ({ data: state.entries }),
  useCreateAttendanceRequest: () => ({ mutate: state.create, isPending: false }),
  useDecideAttendanceRequest: () => ({ mutateAsync: state.decide }),
}))

const request = {
  id: '0b1c2d3e-0000-4000-8000-000000000001',
  employeeId: 'emp-1',
  employeeName: 'Max Muster',
  eventId: null,
  type: 'PAUSE',
  previousOccurredAt: null,
  occurredAt: '2026-12-04T11:00:00.000Z',
  endsAt: '2026-12-04T11:30:00.000Z',
  reason: 'Pause vergessen',
  status: 'PENDING',
  decisionNote: null,
  createdAt: '2026-12-04T15:00:00.000Z',
}

afterEach(() => {
  cleanup()
  state.role = 'TECH'
  state.mine = []
  state.pending = []
  state.entries = []
  state.create.mockReset()
  state.decide.mockReset()
})

const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('MyAttendanceRequests', () => {
  it('sends a missing break and says why sending is not possible yet', () => {
    render(<MyAttendanceRequests timezone='Europe/Vienna' />)
    fireEvent.click(screen.getByRole('button', { name: 'Korrektur beantragen' }))
    const submit = screen.getByRole('button', { name: 'Antrag senden' })
    expect(submit).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Uhrzeit fehlt')

    fill(/^Von/, '00:00')
    fill(/^Bis/, '00:01')
    fill(/^Grund/, 'Pause vergessen')
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    fireEvent.click(submit)

    expect(state.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PAUSE', reason: 'Pause vergessen', endsAt: expect.any(String) }),
      expect.anything(),
    )
  })

  it('offers the own entries of the day and sends the chosen wrong one without a return time', () => {
    state.entries = [{ id: 'evt-9', type: 'CLOCK_OUT', occurredAt: '2026-12-04T17:00:00.000Z' }]
    render(<MyAttendanceRequests timezone='Europe/Vienna' />)
    fireEvent.click(screen.getByRole('button', { name: 'Korrektur beantragen' }))
    fill(/^Stempelung/, 'evt-9')
    expect(screen.queryByLabelText(/^Bis/)).not.toBeInTheDocument()
    fill(/^Richtige Uhrzeit/, '00:00')
    fill(/^Grund/, 'Zu spät gestempelt')
    fireEvent.click(screen.getByRole('button', { name: 'Antrag senden' }))

    expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'evt-9' }), expect.anything())
  })

  it('shows the state of each request with the reason of a rejection', () => {
    state.mine = [request, { ...request, id: 'x', status: 'REJECTED', decisionNote: 'War keine Pause' }]
    render(<MyAttendanceRequests timezone='Europe/Vienna' />)

    const list = screen.getByTestId('my-attendance-requests')
    expect(within(list).getAllByText(/Pause 12:00–12:30/)).toHaveLength(2)
    expect(within(list).getByText('Offen')).toBeInTheDocument()
    expect(within(list).getByText('Abgelehnt')).toBeInTheDocument()
    expect(within(list).getByText('War keine Pause')).toBeInTheDocument()
  })

  it('is not offered to an admin, who corrects entries directly', () => {
    state.role = 'ADMIN'
    render(<MyAttendanceRequests timezone='Europe/Vienna' />)
    expect(screen.queryByRole('button', { name: 'Korrektur beantragen' })).not.toBeInTheDocument()
  })
})

describe('PendingAttendanceRequests', () => {
  it('books a request with one click', async () => {
    state.role = 'ADMIN'
    state.pending = [request]
    render(<PendingAttendanceRequests timezone='Europe/Vienna' />)

    expect(screen.getByText('Korrekturanträge (1)')).toBeInTheDocument()
    expect(screen.getByText(/Max Muster · .*Pause 12:00–12:30/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }))

    await waitFor(() => expect(state.decide).toHaveBeenCalledWith({ id: request.id, decision: 'approve' }))
  })

  it('rejects only with a reason', async () => {
    state.role = 'ADMIN'
    state.pending = [request]
    render(
      <>
        <PendingAttendanceRequests timezone='Europe/Vienna' />
        <EntityActionConfirmHost />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ablehnen' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'War keine Pause' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ablehnen' }))

    await waitFor(() => expect(state.decide).toHaveBeenCalledWith({ id: request.id, decision: 'reject', reason: 'War keine Pause' }))
  })

  it('renders nothing without open requests', () => {
    state.role = 'ADMIN'
    const { container } = render(<PendingAttendanceRequests timezone='Europe/Vienna' />)
    expect(container).toBeEmptyDOMElement()
  })
})
