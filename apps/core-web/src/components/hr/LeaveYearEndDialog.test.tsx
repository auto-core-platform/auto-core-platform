import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MyLeaveResponse } from '@/api/hr'
import { accessForRole } from '@/access/test-access'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LeaveReminderAlert } from './LeaveReminderAlert'
import { LeaveYearEndDialog } from './LeaveYearEndDialog'

registerGermanUiForTests()

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth: fetchMock }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

// Years are only labels here: the server decides what "today" means.
const person = (over: Record<string, unknown>) => ({
  employeeId: 'e1',
  name: 'Anna Rest',
  averageWorkdayMinutes: 480,
  hasLogin: true,
  restMinutes: 2400,
  proposedMinutes: 2400,
  carryoverMinutes: 0,
  status: 'OPEN',
  lots: [],
  forfeitures: [],
  lastReminderAt: null,
  ...over,
})
const lot = (over: Record<string, unknown>) => ({
  originYear: 2024,
  minutes: 960,
  expiresOn: '2026-12-31',
  expiring: true,
  strikable: true,
  ...over,
})
const overview = (employees: unknown[], country = 'AT') => ({
  fromYear: 2026,
  toYear: 2027,
  currentYear: 2026,
  country,
  employees,
})
const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function serve(data: unknown) {
  fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
    Promise.resolve(init?.method === 'POST' ? (_url.endsWith('carryover') ? json(data) : json(null, 204)) : json(data)),
  )
}
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
    .map(([url, init]) => [url as string, (init as RequestInit).body ? JSON.parse((init as RequestInit).body as string) : null])

function renderWithClient(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      {ui}
      <EntityActionConfirmHost />
    </QueryClientProvider>,
  )
}
const open = () => renderWithClient(<LeaveYearEndDialog open onClose={() => undefined} />)

beforeEach(() => fetchMock.mockReset())
afterEach(cleanup)

describe('LeaveYearEndDialog (AUT-3093)', () => {
  it('carries over everyone open or outdated in one click, with changed values in minutes', async () => {
    serve(
      overview([
        person({}),
        person({ employeeId: 'e2', name: 'Ben Alt', status: 'OUTDATED', carryoverMinutes: 480 }),
        person({ employeeId: 'e3', name: 'Cara Fertig', status: 'DONE', carryoverMinutes: 480, restMinutes: 480 }),
        person({ employeeId: 'e4', name: 'Dora Minus', status: 'NONE', restMinutes: -480 }),
      ]),
    )
    open()
    expect(await screen.findByText('Veraltet')).toBeInTheDocument()
    expect(screen.getByText('Übertragen')).toBeInTheDocument()
    expect(screen.getByText('Minus, kein Übertrag')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Übertrag in Tagen für Ben Alt' }), { target: { value: '2,5' } })

    fireEvent.click(screen.getByRole('button', { name: 'Alle übernehmen' }))

    await waitFor(() =>
      expect(posts()).toEqual([
        ['/api/hr/leave/year-end/carryover', { fromYear: 2026, items: [{ employeeId: 'e1' }, { employeeId: 'e2', minutes: 1200 }] }],
      ]),
    )
  })

  it('keeps a hand-entered value out of the one click until it is changed', async () => {
    serve(overview([person({}), person({ employeeId: 'e2', name: 'Hans Hand', status: 'MANUAL', carryoverMinutes: 1440 })]))
    open()
    const input = await screen.findByRole('textbox', { name: 'Übertrag in Tagen für Hans Hand' })
    const row = screen.getByTestId('carryover-row-e2')
    expect(within(row).getByText('Von Hand')).toBeInTheDocument()
    expect(within(row).getByText('Vorschlag: 5 Tage')).toBeInTheDocument()
    expect(input).toHaveValue('3')

    fireEvent.click(screen.getByRole('button', { name: 'Alle übernehmen' }))
    await waitFor(() => expect(posts()).toEqual([['/api/hr/leave/year-end/carryover', { fromYear: 2026, items: [{ employeeId: 'e1' }] }]]))

    fireEvent.change(input, { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Alle übernehmen' }))
    await waitFor(() =>
      expect(posts().at(-1)).toEqual([
        '/api/hr/leave/year-end/carryover',
        { fromYear: 2026, items: [{ employeeId: 'e1' }, { employeeId: 'e2', minutes: 1920 }] },
      ]),
    )
  })

  it('says why nothing can be applied, and shows the empty state', async () => {
    serve(overview([]))
    open()
    expect(await screen.findByText('Kein Resturlaub aus 2026.')).toBeInTheDocument()
    expect(screen.getByText('Kein offener Urlaub.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alle übernehmen' })).toBeDisabled()
    expect(screen.getByText('Nichts zu übertragen')).toBeInTheDocument()
  })

  it('refuses a value that is no number', async () => {
    serve(overview([person({})]))
    open()
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'x' } })
    expect(screen.getByRole('button', { name: 'Alle übernehmen' })).toBeDisabled()
    expect(screen.getByText('Bitte gültige Tage eingeben')).toBeInTheDocument()
  })

  it('shows a load error', async () => {
    fetchMock.mockResolvedValue(json({ message: 'Server kaputt' }, 500))
    open()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('lists origin year and date, marks possible expiry, and sends a reminder', async () => {
    serve(
      overview([
        person({
          status: 'NONE',
          restMinutes: 0,
          hasLogin: false,
          lastReminderAt: '2026-11-02T10:00:00.000Z',
          lots: [lot({}), lot({ originYear: 2026, expiresOn: '2028-12-31', expiring: false, strikable: false })],
        }),
      ]),
    )
    open()
    const row = await screen.findByTestId('open-leave-e1')
    expect(row).toHaveTextContent('Aus 2024: 2 Tage · bis 31.12.2026')
    expect(row).toHaveTextContent('Aus 2026: 2 Tage · bis 31.12.2028')
    expect(within(row).getAllByText('Möglicher Verfall')).toHaveLength(1)
    expect(row).toHaveTextContent('Erinnert am 02.11.2026')
    expect(row).toHaveTextContent('Kein Login')

    fireEvent.click(within(row).getByRole('button', { name: 'Erinnerung senden' }))

    await waitFor(() => expect(posts()).toEqual([['/api/hr/leave/year-end/e1/reminder', null]]))
  })

  it('strikes only with a reason and can undo a strike', async () => {
    serve(
      overview([
        person({ status: 'NONE', lots: [lot({})], forfeitures: [{ id: 'f1', originYear: 2023, minutes: 480, reason: 'Lohn', createdAt: '2026-01-05T00:00:00.000Z' }] }),
      ]),
    )
    open()
    const row = await screen.findByTestId('open-leave-e1')
    fireEvent.click(within(row).getByRole('button', { name: 'Streichen' }))
    const dialog = await screen.findByRole('alertdialog')
    const confirm = within(dialog).getByRole('button', { name: 'Streichen' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Geprüft' } })
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(posts()).toEqual([['/api/hr/leave/year-end/e1/forfeit', { originYear: 2024, minutes: 960, reason: 'Geprüft' }]]),
    )

    expect(row).toHaveTextContent('Gestrichen aus 2023: 1 Tage (Lohn)')
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig', hidden: true }))
    await waitFor(() => expect(posts()).toContainEqual(['/api/hr/leave/forfeitures/f1/revert', null]))
  })
})

describe('LeaveReminderAlert (AUT-3093)', () => {
  it('shows the request with its date to the employee', () => {
    const reminder = { year: 2026, minutes: 480, expiresOn: '2026-12-31', sentAt: '2026-11-02T10:00:00.000Z' }
    render(<LeaveReminderAlert leave={{ reminder } as MyLeaveResponse} />)
    expect(screen.getByTestId('leave-reminder')).toHaveTextContent('Erinnerung vom 02.11.2026')
    expect(screen.getByTestId('leave-reminder')).toHaveTextContent('ab 31.12.2026')
  })

  it('stays away without a reminder', () => {
    render(<LeaveReminderAlert leave={undefined} />)
    expect(screen.queryByTestId('leave-reminder')).not.toBeInTheDocument()
  })
})
