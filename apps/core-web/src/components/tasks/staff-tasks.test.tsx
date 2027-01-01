import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StaffTask } from '@/api/staff-tasks'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { getGlobalSearchQuickActionSections } from '@/components/global-search/global-search-quick-actions-data'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { todayInputValue } from '@/lib/date-utils'
import { formatCurrency } from '@/lib/format'
import deTasks from '../../../../../locales/de/tasks.json' with { type: 'json' }
import { MyTasksCard } from './MyTasksCard'
import { RecordTasksCard } from './RecordTasksCard'
import { StaffTaskDialogHost } from './StaffTaskDialogHost'

const query = <T,>(data: T | undefined, isError = false) => ({ data, isError, refetch: vi.fn() })

const mocks = vi.hoisted(() => ({
  role: 'SALES' as string,
  create: vi.fn(),
  take: vi.fn(),
  result: vi.fn(),
  assign: vi.fn(),
  read: vi.fn(),
  mine: {} as { data: unknown; isError: boolean; refetch: () => void },
  record: {} as { data: unknown; isError: boolean; refetch: () => void },
  toastError: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.toastError } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('@/api/staff-task-result', () => ({ useStaffTaskResult: () => ({ mutateAsync: mocks.result, isPending: false }) }))
vi.mock('@/api/staff-tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/staff-tasks')>()),
  useMyStaffTasks: () => mocks.mine,
  useRecordStaffTasks: () => mocks.record,
  useStaffTaskNotices: () => ({ data: undefined }),
  useStaffTaskAssignees: () => ({
    data: { me: 'me-1', members: [{ id: 'me-1', name: 'Ich Selbst' }, { id: 'm-2', name: 'Anna Berger' }], roles: ['ACCOUNTING'] },
  }),
  useCreateStaffTask: () => ({ mutateAsync: mocks.create, isPending: false }),
  useTakeStaffTask: () => ({ mutateAsync: mocks.take }),
  useAssignStaffTask: () => ({ mutateAsync: mocks.assign, isPending: false }),
  useReadStaffTaskNotices: () => ({ mutate: mocks.read }),
}))

const task = (overrides: Partial<StaffTask> = {}): StaffTask =>
  ({
    id: 't-1',
    kind: 'CALLBACK',
    priority: 'NORMAL',
    status: 'OPEN',
    text: 'Wegen Rechnung anrufen',
    due_on: todayInputValue(),
    due_time: '15:00',
    bucket: 'TODAY',
    assignee_member_id: 'me-1',
    assignee_name: 'Ich Selbst',
    assignee_role: null,
    away_reason: null,
    can_take: false,
    can_work: true,
    can_reassign: true,
    other_site_name: null,
    is_new: false,
    call_attempts: 0,
    phone: '+43 660 1234567',
    links: [{ type: 'customer', id: 'c-1', label: 'Muster GmbH' }],
    hidden_links: 0,
    ...overrides,
  }) as StaffTask

function tomorrow() {
  const day = new Date()
  day.setDate(day.getDate() + 1)
  return todayInputValue(day)
}

function Location() {
  const { search } = useLocation()
  return <output data-testid="search">{search}</output>
}

function renderAt(path: string, ui: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {ui}
      <StaffTaskDialogHost />
      <Location />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.role = 'SALES'
})

describe('callback from the customer page', () => {
  it('is saved in three clicks or fewer: button, save', async () => {
    mocks.record = query({ data: [] })
    mocks.create.mockResolvedValue({})
    renderAt('/customers/c-1', <RecordTasksCard type="customer" id="c-1" />)
    expect(await screen.findByText(deTasks.empty)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deTasks.buttons.callback }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(deTasks.fields.linked.replace('{{links}}', deTasks.links.customer))).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: deTasks.buttons.save }))

    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'CALLBACK', text: deTasks.callbackText, due_on: todayInputValue(), customer_id: 'c-1' }),
      ),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('search')).toHaveTextContent('')
  })

  it('shows the open tasks of the customer with only the actions the member may run', async () => {
    mocks.record = query({
      data: [
        task({
          can_work: false,
          assignee_member_id: 'm-2',
          assignee_name: 'Anna Berger',
          other_site_name: 'Filiale Zwei',
        }),
      ],
    })
    renderAt('/customers/c-1', <RecordTasksCard type="customer" id="c-1" />)
    expect(await screen.findByText('Wegen Rechnung anrufen')).toBeInTheDocument()
    expect(screen.getByText('Anna Berger')).toBeInTheDocument()
    expect(screen.getByText('Filiale Zwei')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deTasks.buttons.reassign })).toBeInTheDocument()
    for (const name of [deTasks.buttons.reached, deTasks.buttons.notReached, deTasks.buttons.done]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('offers the row actions of the visible tasks in Cmd+K', async () => {
    mocks.record = query({ data: [task({ can_reassign: false })] })
    mocks.result.mockResolvedValue({})
    const palette = renderHook(() => useMountedPageActions())
    renderAt('/customers/c-1', <RecordTasksCard type="customer" id="c-1" />)
    await screen.findByText('Wegen Rechnung anrufen')
    await waitFor(() =>
      expect(palette.result.current.map((item) => item.label)).toEqual(
        expect.arrayContaining([deTasks.palette.reached, deTasks.palette.notReached, deTasks.palette.done]),
      ),
    )
    expect(palette.result.current.map((item) => item.label)).not.toContain(deTasks.palette.reassign)
    const reached = palette.result.current.find((item) => item.label === deTasks.palette.reached)!
    expect(reached.children?.map((child) => child.label)).toEqual(['Wegen Rechnung anrufen'])
    act(() => reached.children![0].onSelect?.())
    expect(mocks.result).toHaveBeenCalledWith({ id: 't-1', result: 'REACHED' })
  })

  it('shows why a task without text cannot be saved', async () => {
    mocks.record = query({ data: [] })
    renderAt('/customers/c-1?action=task.create', null)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: deTasks.buttons.save })).toBeDisabled()
    expect(within(dialog).getByText(deTasks.reasons.textRequired)).toBeInTheDocument()
  })

  it('keeps the dialog open when saving fails', async () => {
    mocks.create.mockRejectedValue(new Error('nope'))
    renderAt('/dashboard?action=task.callback', null)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deTasks.buttons.save }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('My tasks card', () => {
  const lists = (tasks: StaffTask[], extra: Partial<{ follow_ups: unknown[]; for_reassignment: StaffTask[] }> = {}) =>
    query({ tasks, follow_ups: [], for_reassignment: [], ...extra })

  it('groups overdue, today and later, shows follow-ups and the phone number, and marks notices read', async () => {
    mocks.mine = lists(
      [
        task({ id: 'o', text: 'Alt', bucket: 'OVERDUE', is_new: true }),
        task({ id: 't', text: 'Heute' }),
        task({ id: 'l', text: 'Später', bucket: 'LATER', kind: 'TASK', phone: null }),
      ],
      { follow_ups: [{ id: 'f', follow_up_on: todayInputValue(), bucket: 'TODAY', note: 'Garantie nachfragen', link: null }] },
    )
    renderAt('/dashboard', <MyTasksCard />)
    expect(await screen.findByRole('heading', { name: deTasks.bucket.OVERDUE })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: deTasks.bucket.TODAY })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: deTasks.bucket.LATER })).toBeInTheDocument()
    expect(screen.getByText(/Garantie nachfragen/)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: '+43 660 1234567' })[0]).toHaveAttribute('href', 'tel:+43 660 1234567')
    expect(screen.getByText(deTasks.new)).toBeInTheDocument()
    expect(mocks.read).toHaveBeenCalled()
  })

  it('records reached with one tap and moves a not reached callback to a new day', async () => {
    mocks.mine = lists([task()])
    mocks.result.mockResolvedValue({})
    renderAt('/dashboard', <MyTasksCard />)
    fireEvent.click(await screen.findByRole('button', { name: deTasks.buttons.reached }))
    expect(mocks.result).toHaveBeenCalledWith({ id: 't-1', result: 'REACHED' })

    fireEvent.click(screen.getByRole('button', { name: deTasks.buttons.notReached }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deTasks.buttons.move }))
    await waitFor(() =>
      expect(mocks.result).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 't-1', result: 'NOT_REACHED', due_on: tomorrow(), due_time: '15:00' }),
      ),
    )
  })

  it('offers taking a role task and reassigning the task of an absent person', async () => {
    mocks.mine = lists(
      [task({ can_take: true, assignee_member_id: null, assignee_name: null, assignee_role: 'ACCOUNTING' })],
      { for_reassignment: [task({ id: 't-2', text: 'Liegt liegen', away_reason: 'ABSENT', assignee_name: 'Urlaub Ursula' })] },
    )
    mocks.role = 'OWNER'
    mocks.take.mockResolvedValue({})
    mocks.assign.mockResolvedValue({})
    renderAt('/dashboard', <MyTasksCard />)
    fireEvent.click(await screen.findByRole('button', { name: deTasks.buttons.take }))
    expect(mocks.take).toHaveBeenCalledWith('t-1')

    expect(screen.getByRole('heading', { name: deTasks.forReassignment })).toBeInTheDocument()
    expect(screen.getByText(deTasks.away.ABSENT)).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: deTasks.buttons.reassign }).at(-1)!)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(deTasks.reasons.assigneeRequired)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('combobox', { name: deTasks.fields.assignee }))
    fireEvent.click(await screen.findByRole('option', { name: 'Anna Berger' }))
    fireEvent.click(within(dialog).getByRole('button', { name: deTasks.buttons.reassign }))
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith({ id: 't-2', assignee_member_id: 'm-2' }))
  })

  it('says that a linked record is hidden without showing it', async () => {
    mocks.mine = lists([task({ links: [], hidden_links: 1, phone: null })])
    renderAt('/dashboard', <MyTasksCard />)
    expect(await screen.findByText(deTasks.hiddenLink)).toBeInTheDocument()
    expect(screen.getByText(deTasks.noPhone)).toBeInTheDocument()
  })

  it('shows the empty state', async () => {
    mocks.mine = lists([])
    renderAt('/dashboard', <MyTasksCard />)
    expect(await screen.findByText(deTasks.empty)).toBeInTheDocument()
  })

  it('shows a load error with retry', async () => {
    mocks.mine = query(undefined, true)
    renderAt('/dashboard', <MyTasksCard />)
    fireEvent.click(await screen.findByRole('button', { name: deTasks.retry }))
    expect(mocks.mine.refetch).toHaveBeenCalledTimes(1)
  })
})

describe('permissions', () => {
  it.each(['TECH', 'DEMO'])('shows %s neither cards nor dialog nor Cmd+K entries', (role) => {
    mocks.role = role
    mocks.mine = query({ tasks: [], follow_ups: [], for_reassignment: [] })
    renderAt('/customers/c-1?action=task.create', <><MyTasksCard /><RecordTasksCard type="customer" id="c-1" /></>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const hrefs = getGlobalSearchQuickActionSections(null, accessForRole(role as FixtureRole)).flatMap((s) => s.items.map((i) => i.href))
    expect(hrefs.filter((href) => href.includes('action=task.'))).toEqual([])
  })

  it('keeps the URL parameters of the page in the Cmd+K entries', () => {
    const hrefs = getGlobalSearchQuickActionSections(null, accessForRole('SALES'), '/vehicle-stock/sales/new', '?vehicleId=v-1').flatMap(
      (s) => s.items.map((i) => i.href),
    )
    expect(hrefs).toContain('/vehicle-stock/sales/new?vehicleId=v-1&action=task.callback')
    expect(hrefs).toContain('/vehicle-stock/sales/new?vehicleId=v-1&action=task.create')
  })

  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'])('offers %s task and callback in Cmd+K on the current page', (role) => {
    const hrefs = getGlobalSearchQuickActionSections(null, accessForRole(role as FixtureRole), '/vehicles/v-1').flatMap((s) =>
      s.items.map((i) => i.href),
    )
    expect(hrefs).toContain('/vehicles/v-1?action=task.callback')
    expect(hrefs).toContain('/vehicles/v-1?action=task.create')
  })
})

describe('open points of closed register days (AUT-4491)', () => {
  it('shows one linked line each for the second person and the terminal difference', async () => {
    mocks.mine = query({
      tasks: [],
      follow_ups: [],
      for_reassignment: [],
      cash_items: [
        { id: 'c-1', kind: 'SECOND_PERSON', register_name: 'Theke', closing_number: 3, amount: '-50.00' },
        { id: 'c-1', kind: 'TERMINAL_DIFFERENCE', register_name: 'Theke', closing_number: 3, amount: '-20.00' },
      ],
    })
    renderAt('/', <MyTasksCard />)

    const list = await screen.findByRole('list', { name: deTasks.cash.title })
    const lines = within(list).getAllByRole('link')
    const line = (template: string, amount: number) =>
      template
        .replace('{{register}}', 'Theke')
        .replace('{{number}}', '3')
        .replace('{{amount}}', formatCurrency(amount))
        .replace(/\s/g, ' ')
    expect(lines.map((link) => link.textContent?.replace(/\s/g, ' '))).toEqual([
      line(deTasks.cash.SECOND_PERSON, -50),
      line(deTasks.cash.TERMINAL_DIFFERENCE, -20),
    ])
    expect(lines.map((link) => link.getAttribute('href'))).toEqual(['/finance/cash-book', '/finance/cash-book'])
    expect(screen.queryByText(deTasks.empty)).not.toBeInTheDocument()
  })

  it('lists a supplier bill whose mark ran out as one line that opens the bill (AUT-4911)', async () => {
    mocks.role = 'ACCOUNTING'
    mocks.mine = query({
      tasks: [],
      follow_ups: [],
      for_reassignment: [],
      cash_items: [],
      bill_holds: [{ id: 'b-1', bill_number: 'ER-7', vendor_name: 'Teile GmbH', open_amount: '300.00', held_until: '2026-12-30' }],
    })
    renderAt('/', <MyTasksCard />)

    const list = await screen.findByRole('list', { name: deTasks.billHold.title })
    const line = within(list).getByRole('link')
    expect(line).toHaveAttribute('href', '/purchase-bills/b-1')
    for (const text of ['30.12.2026', 'Teile GmbH', 'ER-7', '300,00']) expect(line).toHaveTextContent(text)
    expect(screen.queryByText(deTasks.empty)).not.toBeInTheDocument()
  })
})

