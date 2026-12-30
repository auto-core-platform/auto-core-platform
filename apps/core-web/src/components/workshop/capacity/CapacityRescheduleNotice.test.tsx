import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enWorkshop from '../../../../../../locales/en/workshop.json'
import { fetchWithAuth } from '@/api/client'
import type { WorkshopCapacityOrder } from '@/api/workshop'
import { CapacityReadOnlyContext } from '@/features/workshop/capacity/capacity-read-only'
import { i18n } from '@/lib/i18n'
import { CapacityNotInformed } from './CapacityNotInformed'
import { CapacityRescheduleNoticeProvider } from './CapacityRescheduleNoticeProvider'
import { useCapacityOrderMove } from './use-capacity-order-move'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))
const allowed = { current: true }
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/access/access')>()),
  can: () => allowed.current,
}))

/** A customer appointment as GET /api/workshop/orders/:id answers it. */
const ORDER = {
  id: 'order-1',
  order_number: 'WO-1',
  status: 'SCHEDULED',
  bay_id: 'bay-1',
  scheduled_start_at: '2026-10-13T07:00:00.000Z',
  scheduled_end_at: '2026-10-13T10:30:00.000Z',
  bring_at: null,
  customer: { type: 'PRIVATE', first_name: 'Johanna', last_name: 'Huber' },
}

const BAYS = [
  { id: 'bay-1', name: 'Bühne 1' },
  { id: 'bay-3', name: 'Bühne 3' },
] as never

function mockApi(order: Record<string, unknown> = ORDER, patchStatus: () => number = () => 200) {
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) => {
    if (init?.method !== 'PATCH') return new Response(JSON.stringify(order), { status: 200 })
    const status = patchStatus()
    const body = status === 200 ? { ...order, ...JSON.parse(String(init.body)) } : { message: 'Bay is occupied' }
    return new Response(JSON.stringify(body), { status })
  })
}

const patches = () =>
  vi
    .mocked(fetchWithAuth)
    .mock.calls.filter(([, init]) => init?.method === 'PATCH')
    .map(([, init]) => JSON.parse(String(init?.body)))

function Mover({ bayId, targetDate, startIso }: { bayId?: string; targetDate?: string; startIso?: string }) {
  // "today" is before every target day, so no start is clamped to the real clock.
  const { move } = useCapacityOrderMove({ timezone: 'Europe/Vienna', today: '2026-10-11', bays: BAYS })
  return (
    <button type="button" onClick={() => void move({ orderId: 'order-1', bayId, targetDate, startIso })}>
      move
    </button>
  )
}

function renderInPage(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <CapacityRescheduleNoticeProvider>{children}</CapacityRescheduleNoticeProvider>
    </QueryClientProvider>,
  )
}

async function moveToOtherDay() {
  renderInPage(<Mover targetDate="2026-10-15" />)
  fireEvent.click(screen.getByText('move'))
  return screen.findByTestId('planner-reschedule-notice-dialog')
}

/** The "Rückgängig" button of the "moved" message. */
function undoFromMessage() {
  const [, options] = vi.mocked(toast.success).mock.calls.find(([, opts]) => opts?.action)!
  const action = options!.action as { label: string; onClick: () => void }
  return action
}

describe('Capacity move and "Kunde informieren" (AUT-3844)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    allowed.current = true
    await i18n.changeLanguage('de')
  })
  afterEach(cleanup)

  it('WHEN a customer appointment moves to another day THEN "Kunde informieren" opens with both appointments', async () => {
    mockApi()

    await moveToOtherDay()

    expect(screen.getByTestId('planner-reschedule-notice-target')).toHaveTextContent('WO-1 (Johanna Huber)')
    expect(screen.getByTestId('planner-reschedule-notice-move')).toHaveTextContent(/Alt: Bühne 1, .*13.*Neu: Bühne 1, .*15/)
    expect(screen.getByTestId('planner-reschedule-notice-EMAIL')).toBeVisible()
  })

  it('WHEN "Ich rufe an" is chosen THEN the notice is recorded and the capacity week is loaded again', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    mockApi()
    await moveToOtherDay()
    invalidate.mockClear()

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-PHONE'))
    fireEvent.click(screen.getByTestId('planner-reschedule-notice-reached'))

    await waitFor(() => expect(screen.queryByTestId('planner-reschedule-notice-dialog')).not.toBeInTheDocument())
    const posted = vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(posted[0]).toBe('/api/workshop/orders/order-1/reschedule-notice')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workshop', 'capacity'] })
    expect(undoFromMessage().label).toBe('Rückgängig')
    invalidate.mockRestore()
  })

  it('WHEN the dialog is closed with "Später" THEN the message offers "Rückgängig" and it restores bay, day and time', async () => {
    mockApi()
    await moveToOtherDay()

    fireEvent.click(screen.getByRole('button', { name: 'Später' }))
    expect(undoFromMessage().label).toBe('Rückgängig')
    await act(async () => undoFromMessage().onClick())

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Verschieben rückgängig gemacht'))
    expect(patches()[1]).toMatchObject({
      bayId: ORDER.bay_id,
      scheduledStartAt: ORDER.scheduled_start_at,
      scheduledEndAt: ORDER.scheduled_end_at,
      expectedBayId: 'bay-1',
      expectedScheduledStartAt: '2026-10-15T07:00:00.000Z',
      restoreBringAt: null,
    })
  })

  it('WHEN "Verschieben rückgängig machen" is chosen in the dialog THEN the move is taken back and nothing is announced', async () => {
    mockApi()
    await moveToOtherDay()

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-undo'))

    await waitFor(() => expect(screen.queryByTestId('planner-reschedule-notice-dialog')).not.toBeInTheDocument())
    expect(patches()[1]).toMatchObject({ scheduledStartAt: ORDER.scheduled_start_at })
    expect(vi.mocked(toast.success).mock.calls.map(([message]) => message)).toEqual(['Verschieben rückgängig gemacht'])
  })

  it('WHEN the undo is refused THEN the dialog stays open and says why', async () => {
    let calls = 0
    mockApi(ORDER, () => (++calls === 1 ? 200 : 409))
    await moveToOtherDay()

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-undo'))

    expect(await screen.findByTestId('planner-reschedule-notice-error')).toBeVisible()
    expect(screen.getByTestId('planner-reschedule-notice-dialog')).toBeVisible()
  })

  it('WHEN an overdue appointment is taken back THEN its passed start is allowed again', async () => {
    mockApi({ ...ORDER, scheduled_start_at: '2020-10-13T07:00:00.000Z', scheduled_end_at: '2020-10-13T10:30:00.000Z' })
    await moveToOtherDay()

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-undo'))

    await waitFor(() => expect(patches()).toHaveLength(2))
    expect(patches()[1]).toMatchObject({ allowPastStart: true, scheduledStartAt: '2020-10-13T07:00:00.000Z' })
  })

  it('WHEN only the bay changes THEN no customer notice opens and the message still offers "Rückgängig"', async () => {
    mockApi()
    renderInPage(<Mover bayId="bay-3" />)

    fireEvent.click(screen.getByText('move'))

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(screen.queryByTestId('planner-reschedule-notice-dialog')).not.toBeInTheDocument()
    await act(async () => undoFromMessage().onClick())
    expect(patches()[1]).toMatchObject({ bayId: 'bay-1' })
  })

  it('WHEN a bay change only fits from a later time THEN "Kunde informieren" opens', async () => {
    mockApi()
    renderInPage(<Mover bayId="bay-3" startIso="2026-10-13T09:00:00.000Z" />)

    fireEvent.click(screen.getByText('move'))

    expect(await screen.findByTestId('planner-reschedule-notice-dialog')).toBeVisible()
    expect(patches()[0]).toMatchObject({ bayId: 'bay-3', scheduledStartAt: '2026-10-13T09:00:00.000Z' })
  })

  it.each([
    ['no customer', { customer: null }],
    ['an order that is already in the hall', { status: 'INTAKE' }],
  ])('WHEN %s moves to another day THEN no notice opens', async (_name, patch) => {
    mockApi({ ...ORDER, ...patch })
    renderInPage(<Mover targetDate="2026-10-15" />)

    fireEvent.click(screen.getByText('move'))

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(screen.queryByTestId('planner-reschedule-notice-dialog')).not.toBeInTheDocument()
  })
})

const CHIP_ORDER = {
  orderId: 'order-1',
  orderNumber: 'WO-1',
  customerName: 'Johanna Huber',
  customerNotInformed: true,
} as WorkshopCapacityOrder

describe('CapacityNotInformed (AUT-3844)', () => {
  beforeEach(async () => {
    allowed.current = true
    await i18n.changeLanguage('de')
  })
  afterEach(cleanup)

  it('WHEN the customer is not informed THEN one click on the chip opens "Kunde informieren"', async () => {
    renderInPage(<CapacityNotInformed order={CHIP_ORDER} />)

    const mark = screen.getByRole('button', { name: 'Kunde nicht informiert' })
    expect(mark).toHaveClass('min-h-11')
    fireEvent.click(mark)

    expect(await screen.findByTestId('planner-reschedule-notice-dialog')).toHaveTextContent('WO-1 (Johanna Huber)')
  })

  it('names the mark in English', async () => {
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
    await i18n.changeLanguage('en')
    renderInPage(<CapacityNotInformed order={CHIP_ORDER} />)

    expect(screen.getByRole('button', { name: 'Customer not informed' })).toBeVisible()
  })

  it.each(['without the right to change orders', 'on another site'])('WHEN shown %s THEN it is text only', (reason) => {
    allowed.current = reason !== 'without the right to change orders'
    renderInPage(
      <CapacityReadOnlyContext.Provider value={reason === 'on another site'}>
        <CapacityNotInformed order={CHIP_ORDER} />
      </CapacityReadOnlyContext.Provider>,
    )

    expect(screen.getByTestId('capacity-chip-not-informed')).toHaveTextContent('Kunde nicht informiert')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('WHEN nothing is open THEN the chip shows no mark', () => {
    renderInPage(<CapacityNotInformed order={{ ...CHIP_ORDER, customerNotInformed: undefined }} />)

    expect(screen.queryByTestId('capacity-chip-not-informed')).not.toBeInTheDocument()
  })
})
