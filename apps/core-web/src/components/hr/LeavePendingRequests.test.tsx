import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { LeavePendingRequests } from './LeavePendingRequests'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  usePendingLeave: vi.fn(),
  useLeaveSettings: vi.fn(),
  useUpdateLeaveSettings: vi.fn(),
  useDecideLeave: vi.fn(),
  useManagerLeaveNotices: vi.fn(),
  useMarkManagerLeaveNoticeRead: vi.fn(),
}))

vi.mock('@/api/hr', () => mocks)
// AUT-2866: the site scope note is covered by SiteScopeNote.test.tsx.
vi.mock('@/features/site-scope/SiteScopeNote', () => ({ SiteScopeNote: () => null, ListSiteScopeNote: () => null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const request = {
  id: 'leave-1',
  employeeId: 'emp-1',
  startOn: '2099-12-09',
  endOn: '2099-12-11',
  status: 'REQUESTED',
  minutesCharged: 1440,
  note: 'Familie',
  employee: { id: 'emp-1', name: 'Sabine Verkauf', role: 'SALES' },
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
  })
  afterEach(cleanup)

  it('lists open requests with a count and approves one', async () => {
    render(<><LeavePendingRequests averageWorkdayMinutes={() => 480} /><EntityActionConfirmHost /></>)
    expect(screen.getByRole('heading', { name: '1 offener Antrag' })).toBeTruthy()
    const row = screen.getByTestId('leave-pending-leave-1')
    expect(within(row).getByText('Sabine Verkauf')).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Genehmigen' }))
    await waitFor(() => expect(decide).toHaveBeenCalledWith({ id: 'leave-1', decision: 'approve' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Antrag genehmigt'))
  })

  it('requires a reason to reject and sends it', async () => {
    render(<><LeavePendingRequests averageWorkdayMinutes={() => 480} /><EntityActionConfirmHost /></>)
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
    render(<LeavePendingRequests averageWorkdayMinutes={() => 480} />)
    expect(screen.queryByTestId('leave-pending-list')).toBeNull()
    expect(screen.queryByText(/offene/)).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Urlaub braucht Freigabe' })).toBeTruthy()
  })

  it('toasts the server message when the decision fails', async () => {
    decide.mockRejectedValue(new Error('boom'))
    render(<><LeavePendingRequests averageWorkdayMinutes={() => 480} /><EntityActionConfirmHost /></>)
    fireEvent.click(screen.getByRole('button', { name: 'Genehmigen' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Entscheidung fehlgeschlagen'))
  })

  it('saves the tenant setting from the checkbox', async () => {
    render(<><LeavePendingRequests averageWorkdayMinutes={() => 480} /><EntityActionConfirmHost /></>)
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

    render(<LeavePendingRequests averageWorkdayMinutes={() => 480} />)
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'hr_leave', id: 'notice-1' }))
    expect(palette.result.current.map((item) => item.id)).toContain('hrLeave.noticeDismiss')
    palette.result.current.find((item) => item.id === 'hrLeave.noticeDismiss')?.onSelect()
    expect(markNoticeRead).toHaveBeenCalledWith('notice-1', expect.any(Object))
  })
})
