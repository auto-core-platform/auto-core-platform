import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { workshopKeys } from '@/api/workshop'
import { PlannerRescheduleNoticeDialog } from './PlannerRescheduleNoticeDialog'
import type { RescheduleNoticeTarget } from './planner-reschedule-notice'

const mutateAsync = vi.fn()
vi.mock('@/api/workshop-reschedule-notice', () => ({
  useRecordRescheduleNotice: () => ({ mutateAsync, isPending: false }),
}))
const updateOrder = vi.fn()
const fetchOrder = vi.fn()
vi.mock('@/api/workshop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workshop')>()),
  useUpdateWorkshopOrder: () => ({ mutateAsync: updateOrder, isPending: false }),
  workshopOrderDetailQueryOptions: (id: string) => ({
    queryKey: ['workshop', 'order', id],
    queryFn: () => fetchOrder(id),
    retry: false,
  }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const target = { orderId: 'order-1', orderNumber: 'WO-2026-0010', customerName: 'Susi Sorglos' }

function renderDialog(onClose = vi.fn(), client = new QueryClient(), shown: RescheduleNoticeTarget = target) {
  render(
    <QueryClientProvider client={client}>
      <PlannerRescheduleNoticeDialog target={shown} onClose={onClose} />
    </QueryClientProvider>,
  )
  return onClose
}

describe('PlannerRescheduleNoticeDialog (AUT-2078)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue(undefined)
    updateOrder.mockResolvedValue(undefined)
    fetchOrder.mockResolvedValue({})
  })
  afterEach(cleanup)

  it('names the order and customer and offers email, phone and not needed', () => {
    renderDialog()

    expect(screen.getByText(/WO-2026-0010/)).toBeInTheDocument()
    expect(screen.getByText(/Susi Sorglos/)).toBeInTheDocument()
    expect(screen.getByTestId('planner-reschedule-notice-EMAIL')).toBeVisible()
    expect(screen.getByTestId('planner-reschedule-notice-PHONE')).toBeVisible()
    expect(screen.getByTestId('planner-reschedule-notice-NOT_NEEDED')).toBeVisible()
  })

  it.each(['EMAIL', 'PHONE', 'NOT_NEEDED'] as const)('records %s and closes', async (decision) => {
    const onClose = renderDialog()

    fireEvent.click(screen.getByTestId(`planner-reschedule-notice-${decision}`))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'order-1', decision })
    expect(toast.success).toHaveBeenCalled()
  })

  it('stays open and shows the error when the notice is refused', async () => {
    mutateAsync.mockRejectedValue(
      Object.assign(new Error('refused'), { data: { code: 'RESCHEDULE_NOTICE_CONTACT_CONSENT_BLOCKED' } }),
    )
    const onClose = renderDialog()

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-EMAIL'))

    expect(await screen.findByTestId('planner-reschedule-notice-error')).toHaveTextContent(/Kontakterlaubnis|contact permission/)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes quietly when the customer was already informed elsewhere', async () => {
    mutateAsync.mockRejectedValue(
      Object.assign(new Error('not pending'), { data: { code: 'RESCHEDULE_NOTICE_NOT_PENDING' } }),
    )
    const onClose = renderDialog()

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-PHONE'))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(screen.queryByTestId('planner-reschedule-notice-error')).toBeNull()
  })

  it.each([
    ['a recorded decision', undefined],
    ['a case that is no longer open', Object.assign(new Error('not pending'), { data: { code: 'RESCHEDULE_NOTICE_NOT_PENDING' } })],
  ])('refreshes the order detail after %s, so Cmd+K stops offering the action', async (_label, failure) => {
    if (failure) mutateAsync.mockRejectedValue(failure)
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const onClose = renderDialog(vi.fn(), client)

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-PHONE'))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(invalidate).toHaveBeenCalledWith({ queryKey: workshopKeys.detail('order-1') })
  })

  it('keeps the case open when the advisor chooses later', () => {
    const onClose = renderDialog()

    fireEvent.click(screen.getByRole('button', { name: /Später|Later/ }))

    expect(onClose).toHaveBeenCalled()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  const movedTarget = (undo: () => Promise<string | null>): RescheduleNoticeTarget => ({
    ...target,
    move: { previousLabel: 'Bay 1, old slot', nextLabel: 'Bay 2, new slot', undo, announce: vi.fn(), recordPickup: vi.fn() },
  })

  it('AUT-4120: names old and new appointment and takes the move back without informing the customer', async () => {
    const undo = vi.fn().mockResolvedValue(null)
    const onClose = renderDialog(vi.fn(), new QueryClient(), movedTarget(undo))

    expect(screen.getByTestId('planner-reschedule-notice-move')).toHaveTextContent(/Bay 1, old slot.*Bay 2, new slot/)
    fireEvent.click(screen.getByTestId('planner-reschedule-notice-undo'))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(undo).toHaveBeenCalledTimes(1)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('AUT-4120: stays open with the reason when the undo is refused', async () => {
    const onClose = renderDialog(vi.fn(), new QueryClient(), movedTarget(vi.fn().mockResolvedValue('Slot is taken')))

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-undo'))

    expect(await screen.findByTestId('planner-reschedule-notice-error')).toHaveTextContent('Slot is taken')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('AUT-4120: offers no undo when the dialog was opened without a move', () => {
    renderDialog()

    expect(screen.queryByTestId('planner-reschedule-notice-undo')).toBeNull()
    expect(screen.queryByTestId('planner-reschedule-notice-move')).toBeNull()
  })

  it.each(['later', 'close'])('AUT-4120: a refused undo is gone from the next move after %s', async (path) => {
    const client = new QueryClient()
    const dialog = (shown: RescheduleNoticeTarget | null) => (
      <QueryClientProvider client={client}>
        <PlannerRescheduleNoticeDialog target={shown} onClose={vi.fn()} />
      </QueryClientProvider>
    )
    const first = movedTarget(vi.fn().mockResolvedValue('Slot is taken'))
    const view = render(dialog(first))
    fireEvent.click(screen.getByTestId('planner-reschedule-notice-undo'))
    await screen.findByTestId('planner-reschedule-notice-error')

    fireEvent.click(screen.getByRole('button', { name: path === 'later' ? /Später|Later/ : /Close|Schließen/ }))
    view.rerender(dialog(null))
    view.rerender(dialog(movedTarget(vi.fn())))

    expect(screen.queryByTestId('planner-reschedule-notice-error')).toBeNull()
  })

  it('AUT-4120: a refusal that arrives after the dialog closed does not show on the next move', async () => {
    let refuse!: (message: string) => void
    const client = new QueryClient()
    const dialog = (shown: RescheduleNoticeTarget) => (
      <QueryClientProvider client={client}>
        <PlannerRescheduleNoticeDialog target={shown} onClose={vi.fn()} />
      </QueryClientProvider>
    )
    const undo = () => new Promise<string | null>((resolve) => { refuse = resolve })
    const view = render(dialog(movedTarget(undo)))
    fireEvent.click(screen.getByTestId('planner-reschedule-notice-undo'))
    view.rerender(dialog(movedTarget(vi.fn())))

    await act(async () => refuse('Slot is taken'))

    expect(screen.queryByTestId('planner-reschedule-notice-error')).toBeNull()
  })
})

describe('PlannerRescheduleNoticeDialog: promised pickup (AUT-4146)', () => {
  const stale = { pickup_promised_at: '2026-02-26T15:00:00.000Z', scheduledEndAt: '2026-03-03T11:00:00.000Z' }
  const recordPickup = vi.fn()
  const moved: RescheduleNoticeTarget = {
    ...target,
    move: { previousLabel: 'a', nextLabel: 'b', undo: vi.fn(), announce: vi.fn(), recordPickup },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    updateOrder.mockResolvedValue(undefined)
    fetchOrder.mockResolvedValue(stale)
  })
  afterEach(cleanup)

  it('names the old promise, takes the new one over with one click and remembers it for undo', async () => {
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    renderDialog(vi.fn(), client, moved)

    const offer = await screen.findByTestId('planner-pickup-offer')
    expect(offer).toHaveTextContent(/26\.02\.2026, 16:00.*03\.03\.2026, 16:00/)
    fireEvent.click(screen.getByRole('button', { name: /Neue Abholzeit übernehmen|Use new pickup time/ }))

    expect(await screen.findByTestId('planner-pickup-adopted')).toHaveTextContent('03.03.2026, 16:00')
    expect(updateOrder).toHaveBeenCalledWith({
      id: 'order-1',
      pickupPromisedAt: '2026-03-03T15:00:00.000Z',
      expectedPickupPromisedAt: '2026-02-26T15:00:00.000Z',
    })
    expect(recordPickup).toHaveBeenCalledWith({
      previous: '2026-02-26T15:00:00.000Z',
      adopted: '2026-03-03T15:00:00.000Z',
    })
    expect(screen.queryByTestId('planner-pickup-offer')).toBeNull()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workshop', 'appointment-mail-preview'] })
  })

  it('keeps the question and shows the reason when the save is refused', async () => {
    updateOrder.mockRejectedValue(new Error('refused'))
    renderDialog(vi.fn(), new QueryClient(), moved)

    fireEvent.click(await screen.findByRole('button', { name: /Neue Abholzeit übernehmen|Use new pickup time/ }))

    expect(await screen.findByTestId('planner-pickup-error')).toBeVisible()
    expect(screen.getByTestId('planner-pickup-offer')).toBeVisible()
    expect(recordPickup).not.toHaveBeenCalled()
  })

  it.each([
    ['without a promised pickup', { scheduledEndAt: stale.scheduledEndAt }],
    ['while the promise still holds', { ...stale, pickup_promised_at: '2026-03-04T15:00:00.000Z' }],
  ])('asks nothing %s', async (_label, order) => {
    fetchOrder.mockResolvedValue(order)
    renderDialog()

    await waitFor(() => expect(fetchOrder).toHaveBeenCalledWith('order-1'))
    await act(async () => {})
    expect(screen.queryByTestId('planner-pickup-offer')).toBeNull()
    expect(screen.queryByTestId('planner-pickup-unknown')).toBeNull()
  })

  it('says when the pickup time could not be checked', async () => {
    fetchOrder.mockRejectedValue(new Error('offline'))
    renderDialog()

    expect(await screen.findByTestId('planner-pickup-unknown')).toBeVisible()
  })
})
