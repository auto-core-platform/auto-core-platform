import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import { RecordTransferDialog } from './TransferPaymentDialogs'

vi.mock('@/api/usePostingLock', () => ({ useBookingLock: () => undefined }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchWithAuth: vi.fn(),
}))

registerGermanUiForTests()

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: (name) => name.startsWith(label) }), { target: { value } })

function open(onOpenChange: (open: boolean) => void) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordTransferDialog invoiceId="inv-1" outstanding={1200} open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  )
  fill(deFinance.settlement.transfer.amount, '500')
  fill(deFinance.settlement.transfer.reference, 'Teilzahlung')
  return screen.getByRole('button', { name: deFinance.settlement.transfer.submit })
}

/** Both clicks in one tick: the button is not yet re-rendered as disabled. */
const clickTwice = (button: HTMLElement) =>
  act(async () => {
    button.click()
    button.click()
  })

describe('RecordTransferDialog double submit (AUT-4218)', () => {
  it('WHEN submitted twice in the same tick THEN one request is sent and the dialog closes', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => new Response('{}', { status: 201 }))
    const onOpenChange = vi.fn()

    await clickTwice(open(onOpenChange))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('WHEN the request fails THEN the dialog stays open and a retry reuses the same key', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => new Response('{}', { status: 500 }))
    const onOpenChange = vi.fn()
    const button = open(onOpenChange)

    await clickTwice(button)
    await waitFor(() => expect(button).toBeEnabled())
    await clickTwice(button)

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(2))
    const [first, second] = vi.mocked(fetchWithAuth).mock.calls.map(
      ([, init]) => (JSON.parse(String(init?.body)) as { idempotencyKey: string }).idempotencyKey,
    )
    expect(second).toBe(first)
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe('RecordTransferDialog date rules (AUT-3327)', () => {
  const sent = () =>
    vi.mocked(fetchWithAuth).mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)
  const asksThenBooks = () =>
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 'PAYMENT_CONFIRMATION_REQUIRED', paymentWarnings: [{ kind: 'OLD_DATE' }] }),
          { status: 409 },
        ),
      )
      .mockImplementation(async () => new Response('{}', { status: 201 }))

  it('WHEN the date is in the future THEN the field says so and nothing can be sent', () => {
    const button = open(vi.fn())
    const date = screen.getByPlaceholderText('TT.MM.JJJJ')

    fireEvent.change(date, { target: { value: `31.12.${new Date().getFullYear() + 1}` } })

    expect(screen.getByTestId('field-error')).toHaveTextContent('Das Datum darf nicht in der Zukunft liegen.')
    expect(date).toHaveAttribute('aria-invalid', 'true')
    expect(button).toBeDisabled()
  })

  it('WHEN the API asks back THEN confirming books the same request with confirmWarnings', async () => {
    asksThenBooks()
    const onOpenChange = vi.fn()

    fireEvent.click(open(onOpenChange))
    await screen.findByText(deFinance.settlement.check.oldDate)
    fireEvent.click(screen.getByRole('button', { name: deFinance.settlement.check.confirm }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    const [first, second] = sent()
    expect(first).not.toHaveProperty('confirmWarnings')
    expect(second).toEqual({ ...first, confirmWarnings: true })
  })

  it('WHEN the question is dismissed THEN nothing more is sent and the dialog stays', async () => {
    asksThenBooks()
    const onOpenChange = vi.fn()

    fireEvent.click(open(onOpenChange))
    fireEvent.click(await screen.findByRole('button', { name: deFinance.settlement.check.back }))

    await waitFor(() => expect(screen.queryByText(deFinance.settlement.check.title)).not.toBeInTheDocument())
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
