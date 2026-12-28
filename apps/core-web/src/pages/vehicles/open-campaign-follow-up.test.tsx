import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { deVehicles } from '@/test/de-vehicles'
import OpenCampaignsList from './OpenCampaignsList'

const role = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'TECH' }))
const followUp = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  history: { data: { data: [] as unknown[] }, isLoading: false, isError: false },
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))
vi.mock('@/api/vehicle-notices')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/follow-up', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/follow-up')>()),
  useFollowUpHistory: () => followUp.history,
  useRecordFollowUp: () => ({ mutateAsync: followUp.mutateAsync, isPending: false }),
}))

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'RECALL',
  status: 'OPEN',
  title: `Synthetic recall ${id}`,
  external_ref: `SYN-${id}`,
  workshop_order_id: null,
  open_order: null,
  customer: null,
  follow_up: null,
  vehicle: { id: 'v-1', make: 'Skoda', model: 'Octavia', plate: 'W-1234' },
  ...extra,
})

const contacted = {
  id: 'entry-1',
  outcome: 'NO_ANSWER',
  status: 'IN_PROGRESS',
  note: 'Mailbox',
  actor_name: 'Alex Advisor',
  created_at: '2026-12-01T10:00:00.000Z',
  follow_up_on: '2026-12-03',
  is_current: true,
}

function mockList(rows: unknown[]) {
  vi.mocked(noticesApi.useOpenNoticeMakes).mockReturnValue({ data: [] } as never)
  vi.mocked(noticesApi.useOpenVehicleNotices).mockReturnValue({
    data: { data: rows, total: rows.length },
    isError: false,
    isSuccess: true,
    isPending: false,
    refetch: vi.fn(),
  } as never)
}

const lastFilters = () => {
  const lists = vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls.filter(([filters]) => filters.limit === 25)
  return lists[lists.length - 1][0]
}

const renderList = () =>
  render(
    <MemoryRouter>
      <OpenCampaignsList />
    </MemoryRouter>,
  )

const openDialog = () => fireEvent.click(screen.getByRole('button', { name: deVehicles.followUp.action }))

describe('open campaigns follow-up (AUT-3676)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    role.current = 'ADMIN'
    followUp.history = { data: { data: [] }, isLoading: false, isError: false }
    vi.mocked(noticesApi.useResolveOpenNotice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(noticesApi.useAddNoticeTasks).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(noticesApi.useVehicleNotices).mockReturnValue({
      data: {
        data: [
          { id: 'a', type: 'RECALL', title: 'Synthetic recall a', external_ref: 'SYN-a' },
          { id: 'b', type: 'CAMPAIGN', title: 'Synthetic campaign b', external_ref: 'SYN-b' },
          { id: 'w', type: 'WARNING', title: 'Synthetic warning', external_ref: null },
        ],
      },
    } as never)
    await ensureNamespaceLoaded('vehicles')
  })
  afterEach(cleanup)

  it('shows who reached out, when and what on the row, and nothing before the first contact', () => {
    mockList([row('a', { follow_up: contacted }), row('c')])
    renderList()

    const stands = screen.getAllByTestId('open-campaign-follow-up')
    expect(stands).toHaveLength(1)
    expect(stands[0]).toHaveTextContent(deVehicles.followUp.outcomes.NO_ANSWER)
    expect(stands[0]).toHaveTextContent('Alex Advisor')
    expect(stands[0]).toHaveTextContent('2026')
    expect(stands[0]).toHaveTextContent('Mailbox')
    expect(stands[0]).toHaveTextContent(/Wiedervorlage/)
  })

  it.each(['APPOINTMENT_BOOKED', 'DECLINED'] as const)(
    'does not label an open recall as done after %s',
    (outcome) => {
      mockList([row('a', { follow_up: { ...contacted, outcome, status: 'DONE' } })])
      renderList()

      const stand = screen.getByTestId('open-campaign-follow-up')
      expect(stand).toHaveTextContent(deVehicles.followUp.outcomes[outcome])
      expect(stand).not.toHaveTextContent(deVehicles.followUp.stand.DONE)
    },
  )

  it('filters by "not contacted" and "resubmission due", and resets to all', () => {
    mockList([row('a')])
    renderList()
    const select = screen.getByLabelText(deVehicles.openCampaigns.contact.label)

    fireEvent.change(select, { target: { value: 'NOT_CONTACTED' } })
    expect(lastFilters()).toMatchObject({ contact: 'NOT_CONTACTED', page: 1 })
    fireEvent.change(select, { target: { value: 'RESUBMISSION_DUE' } })
    expect(lastFilters()).toMatchObject({ contact: 'RESUBMISSION_DUE' })
    fireEvent.change(select, { target: { value: 'all' } })
    expect(lastFilters().contact).toBeUndefined()
  })

  it('offers the other campaigns and recalls of the vehicle and records them with the same call', async () => {
    followUp.mutateAsync.mockResolvedValue({})
    mockList([row('a')])
    renderList()
    openDialog()

    expect(vi.mocked(noticesApi.useVehicleNotices)).toHaveBeenCalledWith('v-1', 'OPEN')
    expect(screen.queryByRole('checkbox', { name: /Synthetic warning/ })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /Synthetic recall a/ })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: /Synthetic campaign b/ }))
    fireEvent.click(screen.getByRole('combobox', { name: deVehicles.followUp.outcome }))
    fireEvent.click(await screen.findByRole('option', { name: deVehicles.followUp.outcomes.REACHED }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() =>
      expect(followUp.mutateAsync).toHaveBeenCalledWith({
        subject_type: 'VEHICLE_NOTICE',
        subject_id: 'a',
        outcome: 'REACHED',
        also_subject_ids: ['b'],
      }),
    )
  })

  it('shows the empty history, and the load error of the history', () => {
    mockList([row('a')])
    const { unmount } = renderList()
    openDialog()
    expect(screen.getByText(deVehicles.followUp.history.empty)).toBeInTheDocument()
    unmount()

    followUp.history = { data: { data: [] }, isLoading: false, isError: true }
    renderList()
    openDialog()
    expect(screen.getByText(deVehicles.followUp.history.error)).toBeInTheDocument()
  })

  it('shows the customer block in the follow-up dialog (AUT-3681)', () => {
    mockList([row('a', { customer_hint: { block_level: 'ALL', block_reason: 'Zahlungsausfall', do_not_contact: false } })])
    renderList()
    openDialog()

    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('Zahlungsausfall')).toBeTruthy()
    expect(dialog.queryByText(deVehicles.customerContact.doNotContact)).toBeNull()
  })

  it('hides "Nachfassen" from roles that may not manage notices', () => {
    role.current = 'TECH'
    mockList([row('a', { follow_up: contacted })])
    renderList()

    expect(screen.queryByRole('button', { name: deVehicles.followUp.action })).toBeNull()
    expect(screen.getByTestId('open-campaign-follow-up')).toBeInTheDocument()
  })
})
