import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { CreditNoteRecipientDialog } from './CreditNoteRecipientDialog'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/customers/use-customer-picker-search', () => ({
  useCustomerPickerSearch: () => ({
    input: '', setInput: vi.fn(), isLoading: false, customers: [{ id: 'cust-2', type: 'COMPANY', company_name: 'Probe KG' }],
  }),
}))

const text = deFinance.creditNotes.detail.changeRecipient
const onClose = vi.fn()

async function chooseAndSubmit() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreditNoteRecipientDialog creditNoteId="cn-1" current={{ id: 'cust-1', name: 'Muster GmbH' }} onClose={onClose} />
    </QueryClientProvider>,
  )
  expect(screen.getByText(text.current.replace('{{name}}', 'Muster GmbH'))).toBeVisible()
  fireEvent.click(screen.getByRole('combobox', { name: text.label }))
  fireEvent.click(await screen.findByText('Probe KG'))
  fireEvent.click(await screen.findByRole('button', { name: text.submit }))
}

describe('CreditNoteRecipientDialog (AUT-4541)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('sends the chosen customer for all open deliveries of the note and closes', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(null, { status: 204 }))
    await chooseAndSubmit()

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    const [url, init] = vi.mocked(fetchWithAuth).mock.calls[0]
    expect(url).toBe('/api/sales/collective-invoices/recipient')
    expect(JSON.parse(String(init?.body))).toEqual({ creditNoteId: 'cn-1', recipientCustomerId: 'cust-2' })
    expect(toast.success).toHaveBeenCalledWith(text.done)
  })

  it('WHEN the server refuses THEN the reason shows and the choice stays', async () => {
    const code = 'COLLECTIVE_RECIPIENT_NOT_ALLOWED'
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ statusCode: 422, code, message: code }), { status: 422 }))
    await chooseAndSubmit()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes[code]))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('combobox', { name: text.label })).toHaveTextContent('Probe KG')
    expect(screen.getByRole('button', { name: text.submit })).toBeEnabled()
  })
})
