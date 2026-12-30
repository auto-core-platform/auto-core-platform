import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderInvoicePayments } from '@/test/invoice-payments-on-page'
import deFinance from '../../../../../locales/de/finance.json'
import { RecordTransferDialog } from './TransferPaymentDialogs'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/register-payments', () => ({ useRegisterPayments: () => ({ data: undefined }) }))
vi.mock('@/api/useCustomerAdvances', () => ({
  useAdvanceCandidates: () => ({ data: undefined }),
  useOffsetCustomerAdvance: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAuthSession: () => ({ data: { bankReconciliationEnabled: true } }),
}))

registerGermanUiForTests()

const { delivery, errors } = deFinance.settlement

/** What the server holds: the key of the booked payment, if any. */
let bookedKey: string | null
let posted: string[]
let reply: 'ok' | 'lost-booked' | 'lost-unbooked' | 'lost-unreadable' | 'gateway-booked'
/** Reads that still fail after the POST. */
let failingReads: number

const settlement = () =>
  new Response(
    JSON.stringify({
      invoiceId: 'inv-1',
      invoiceStatus: 'ISSUED',
      rksvMode: 'REQUIRED_ACP_RKSV',
      outstanding: '84.00',
      payment: bookedKey
        ? { id: 'pay-1', idempotencyKey: bookedKey, status: 'SETTLED', method: 'CASH', amount: '84.00', fiscalReceipts: [] }
        : null,
    }),
    { status: 200 },
  )

beforeEach(() => {
  bookedKey = null
  posted = []
  reply = 'ok'
  failingReads = 0
  vi.mocked(fetchWithAuth).mockImplementation(async (_input, init) => {
    if (init?.method !== 'POST') {
      if (reply === 'lost-unreadable' && posted.length) throw new TypeError('Failed to fetch')
      if (posted.length && failingReads-- > 0) throw new TypeError('Failed to fetch')
      return settlement()
    }
    const key = (JSON.parse(String(init.body)) as { idempotencyKey: string }).idempotencyKey
    posted.push(key)
    if (reply !== 'lost-unbooked' && reply !== 'lost-unreadable') bookedKey = key
    if (reply === 'gateway-booked') return new Response('{}', { status: 502 })
    if (reply !== 'ok') throw new TypeError('Failed to fetch')
    return settlement()
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

async function goOnline(spy: ReturnType<typeof goOffline>) {
  spy.mockReturnValue(true)
  await act(async () => {
    window.dispatchEvent(new Event('online'))
  })
}

const provide = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } })}>
    <MemoryRouter>{ui}</MemoryRouter>
  </QueryClientProvider>
)

async function openCashForm() {
  const view = renderInvoicePayments()
  const button = await screen.findByRole('button', { name: deFinance.actions.recordSettlement })
  await waitFor(() => expect(screen.getByRole('textbox', { name: deFinance.settlement.transfer.amount })).toHaveValue('84,00'))
  return { ...view, button }
}

describe('cash payment over a bad network (AUT-3340)', () => {
  it('WHEN offline THEN the notice shows at once and the payment is sent once when the network is back', async () => {
    const { button } = await openCashForm()
    const offline = goOffline()

    fireEvent.click(button)

    expect(await screen.findByText(delivery.offline, undefined, { timeout: 1000 })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('textbox', { name: deFinance.settlement.transfer.amount }), { key: 'Enter' })
    expect(posted).toHaveLength(0)

    await goOnline(offline)

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deFinance.settlement.toast.recorded))
    expect(posted).toHaveLength(1)
    expect(screen.queryByText(delivery.offline)).not.toBeInTheDocument()
  })

  it('WHEN the waiting payment is cancelled THEN nothing is sent', async () => {
    const { button } = await openCashForm()
    const offline = goOffline()
    fireEvent.click(button)

    fireEvent.click(await screen.findByRole('button', { name: deFinance.actions.cancel }))
    await waitFor(() => expect(button).toBeEnabled())
    await goOnline(offline)

    expect(posted).toHaveLength(0)
    expect(toast.message).toHaveBeenCalledWith(delivery.cancelled)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('WHEN the page is left while the payment waits THEN it is withdrawn', async () => {
    const { button, unmount } = await openCashForm()
    const offline = goOffline()
    fireEvent.click(button)
    await screen.findByText(delivery.offline)

    await act(async () => unmount())
    await goOnline(offline)

    expect(posted).toHaveLength(0)
    expect(toast.message).toHaveBeenCalledWith(delivery.cancelled)
  })

  it('WHEN the reply is lost after booking THEN it says the payment is booked', async () => {
    reply = 'lost-booked'
    const { button } = await openCashForm()

    fireEvent.click(button)

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(delivery.confirmed))
    expect(toast.error).not.toHaveBeenCalled()
    expect(posted).toHaveLength(1)
  })

  it('WHEN the request never arrived THEN it says not booked and a retry reuses the key', async () => {
    reply = 'lost-unbooked'
    const { button } = await openCashForm()

    fireEvent.click(button)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errors.notBooked))
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)

    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[1]).toBe(posted[0])
  })

  it('WHEN the state cannot be read either THEN it says so and claims neither outcome', async () => {
    reply = 'lost-unreadable'
    const { button } = await openCashForm()

    fireEvent.click(button)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errors.stateUnknown))
    expect(toast.success).not.toHaveBeenCalled()
  })

  // The server still shows 84,00 open after these 20,00, so the form stays usable.
  it.each([
    ['the reply and the first read are lost', 'lost-booked', 1, errors.stateUnknown],
    ['a gateway error follows the booking', 'gateway-booked', 0, null],
  ] as const)('WHEN %s THEN the reload confirms the part payment and no second one is sent', async (_case, mode, reads, firstToast) => {
    reply = mode
    failingReads = reads
    const { button } = await openCashForm()
    const amount = screen.getByRole('textbox', { name: deFinance.settlement.transfer.amount })
    fireEvent.change(amount, { target: { value: '20,00' } })

    fireEvent.click(button)

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(delivery.confirmed))
    if (firstToast) expect(toast.error).toHaveBeenCalledWith(firstToast)
    // The typed part amount is gone: the form offers the open rest again.
    await waitFor(() => expect(amount).toHaveValue('84,00'))
    expect(posted).toHaveLength(1)
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('WHEN the reload still misses the booking THEN a second click sends the same key', async () => {
    reply = 'lost-unreadable'
    const { button } = await openCashForm()

    fireEvent.click(button)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errors.stateUnknown))
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)

    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[1]).toBe(posted[0])
  })
})

function openTransfer() {
  const onOpenChange = vi.fn()
  const view = render(provide(<RecordTransferDialog invoiceId="inv-1" outstanding={84} open onOpenChange={onOpenChange} />))
  fireEvent.change(screen.getByRole('textbox', { name: (name) => name.startsWith(deFinance.settlement.transfer.reference) }), {
    target: { value: 'Ref' },
  })
  return { ...view, onOpenChange, submit: screen.getByRole('button', { name: deFinance.settlement.transfer.submit }) }
}

describe('transfer over a bad network (AUT-3340)', () => {
  it('WHEN offline THEN the notice shows and the transfer is sent once when the network is back', async () => {
    const offline = goOffline()
    const { submit, onOpenChange } = openTransfer()

    fireEvent.click(submit)
    expect(await screen.findByText(delivery.offline, undefined, { timeout: 1000 })).toBeInTheDocument()
    await goOnline(offline)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(posted).toHaveLength(1)
  })

  it('WHEN the dialog is closed while the transfer waits THEN nothing is sent', async () => {
    const offline = goOffline()
    const { submit, unmount } = openTransfer()
    fireEvent.click(submit)
    await screen.findByText(delivery.offline)

    await act(async () => unmount())
    await goOnline(offline)

    expect(posted).toHaveLength(0)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('WHEN the reply is lost after booking THEN it says booked and closes', async () => {
    reply = 'lost-booked'
    const { submit, onOpenChange } = openTransfer()

    fireEvent.click(submit)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toast.success).toHaveBeenCalledWith(delivery.confirmed)
    expect(posted).toHaveLength(1)
  })

  it('WHEN the request never arrived THEN it says not booked and the dialog stays open', async () => {
    reply = 'lost-unbooked'
    const { submit, onOpenChange } = openTransfer()

    fireEvent.click(submit)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errors.notBooked))
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
