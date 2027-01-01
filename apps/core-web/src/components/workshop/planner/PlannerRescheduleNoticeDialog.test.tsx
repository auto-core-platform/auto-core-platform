import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { workshopKeys } from '@/api/workshop'
import { PlannerRescheduleNoticeDialog } from './PlannerRescheduleNoticeDialog'
import type { RescheduleNoticeTarget } from './planner-reschedule-notice'

const mutateAsync = vi.fn()
const status = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('@/api/workshop-reschedule-notice', () => ({
  useRecordRescheduleNotice: () => ({ mutateAsync, isPending: false }),
  useRescheduleNoticeStatus: () => ({ data: status.current, isFetchedAfterMount: true }),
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
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))

const pending = {
  pending: true,
  previousStartAt: '2030-01-07T07:00:00.000Z',
  newStartAt: '2030-01-09T09:00:00.000Z',
  timeZone: 'Europe/Vienna',
  phone: '+43 660 1234567',
  email: 'susi@example.at',
  emailBlock: null,
}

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
    status.current = pending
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

  const click = (testId: string) => fireEvent.click(screen.getByTestId(`planner-reschedule-notice-${testId}`))
  const phoneReached = () => {
    click('PHONE')
    click('reached')
  }

  it.each([
    ['EMAIL', () => click('EMAIL')],
    ['PHONE', phoneReached],
    ['NOT_NEEDED', () => click('NOT_NEEDED')],
  ] as const)('records %s and closes', async (decision, act) => {
    const onClose = renderDialog()

    act()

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

  it.each([
    ['from the menu', false],
    ['after a move', true],
  ])('closes and says so when the customer was already informed elsewhere, %s', async (_label, moved) => {
    mutateAsync.mockRejectedValue(
      Object.assign(new Error('not pending'), { data: { code: 'RESCHEDULE_NOTICE_NOT_PENDING' } }),
    )
    const onClose = renderDialog(vi.fn(), new QueryClient(), moved ? movedTarget(vi.fn()) : target)

    phoneReached()

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(screen.queryByTestId('planner-reschedule-notice-error')).toBeNull()
    expect(toast.info).toHaveBeenCalled()
  })

  it('AUT-4147: shows phone and email to tap, and both appointments without a move', () => {
    renderDialog()

    expect(screen.getByRole('link', { name: '+43 660 1234567' })).toHaveAttribute('href', 'tel:+436601234567')
    expect(screen.getByRole('link', { name: 'susi@example.at' })).toHaveAttribute('href', 'mailto:susi@example.at')
    expect(screen.getByTestId('planner-reschedule-notice-move')).toHaveTextContent(/07\.01\.2030, 08:00.*09\.01\.2030, 10:00/)
    expect(screen.getByTestId('planner-reschedule-notice-EMAIL')).toBeEnabled()
  })

  it('AUT-4905: offers the other numbers of the customer as call links', () => {
    status.current = { ...pending, further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }] }
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: /Weitere Nummern|Other numbers/ }))

    expect(screen.getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('AUT-4147: says when phone and email are missing', () => {
    status.current = { ...pending, phone: null, email: null, emailBlock: 'NO_ADDRESS' }
    renderDialog()

    expect(screen.getByTestId('planner-reschedule-notice-contact-phone')).toHaveTextContent(/Keine Telefonnummer|No phone number/)
    expect(screen.getByTestId('planner-reschedule-notice-contact-email')).toHaveTextContent(/Keine E-Mail-Adresse|No email address/)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it.each([
    ['NO_CONSENT', /Keine Zustimmung zu E-Mails|No consent to emails/],
    ['CONSENT_WITHDRAWN', /widerrufen|withdrawn/],
    ['WORKSHOP_INCOMPLETE', /Werkstattdaten|Workshop details/],
  ])('AUT-4147: a blocked email (%s) is disabled with its reason and offers no mail text', (emailBlock, reason) => {
    status.current = { ...pending, emailBlock }
    renderDialog()

    const email = screen.getByTestId('planner-reschedule-notice-EMAIL')
    expect(email).toBeDisabled()
    expect(email).toHaveAccessibleDescription(reason)
    expect(screen.queryByRole('button', { name: /Mail anzeigen|Show email/ })).toBeNull()
  })

  it('AUT-4147: "Nicht erreicht" records nothing and leaves the case open', () => {
    const onClose = renderDialog()

    click('PHONE')
    click('missed')

    expect(mutateAsync).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
    expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/bleibt offen|stays open/))
  })

  it.each([
    ['after a move', true],
    ['from the menu', false],
  ])('AUT-4147: does not open when nothing is left to tell %s', async (_label, moved) => {
    status.current = { pending: false }
    const onClose = renderDialog(
      vi.fn(),
      new QueryClient(),
      moved ? movedTarget(vi.fn()) : target,
    )

    expect(screen.queryByTestId('planner-reschedule-notice-dialog')).toBeNull()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(toast.info).toHaveBeenCalledTimes(moved ? 0 : 1)
  })

  it.each([
    ['a recorded decision', undefined],
    ['a case that is no longer open', Object.assign(new Error('not pending'), { data: { code: 'RESCHEDULE_NOTICE_NOT_PENDING' } })],
  ])('refreshes the order detail after %s, so Cmd+K stops offering the action', async (_label, failure) => {
    if (failure) mutateAsync.mockRejectedValue(failure)
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const onClose = renderDialog(vi.fn(), client)

    phoneReached()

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
    status.current = pending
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

  it('AUT-4147: back on the told time with an end after the promised pickup: no dialog, but a warning', async () => {
    status.current = { pending: false }
    const onClose = renderDialog(vi.fn(), new QueryClient(), moved)

    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('26.02.2026, 16:00')))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('planner-reschedule-notice-dialog')).toBeNull()
  })

  it('AUT-4147: no dialog and no warning while the promised pickup still holds', async () => {
    status.current = { pending: false }
    fetchOrder.mockResolvedValue({ ...stale, pickup_promised_at: '2026-03-04T15:00:00.000Z' })
    renderDialog(vi.fn(), new QueryClient(), moved)

    await waitFor(() => expect(fetchOrder).toHaveBeenCalledWith('order-1'))
    await act(async () => {})
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('says when the pickup time could not be checked', async () => {
    fetchOrder.mockRejectedValue(new Error('offline'))
    renderDialog()

    expect(await screen.findByTestId('planner-pickup-unknown')).toBeVisible()
  })
})
