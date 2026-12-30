import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { i18n } from '@/lib/i18n'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { CustomerTransferDialog } from './CustomerTransferDialog'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'digest',
  useScopeContextReady: () => true,
}))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))

const t = deFinance.receivables.customerPayment
const items = [
  { invoiceId: 'a', invoiceNumber: 'RE-1001', dueDate: '2000-01-01', outstanding: '100.00' },
  { invoiceId: 'b', invoiceNumber: 'RE-1002', dueDate: '2000-02-01', outstanding: '50.00' },
]

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))

function answer(post: () => Promise<Response> = () => json({ invoiceIds: ['a', 'b'] }, 201), candidates = items) {
  vi.mocked(fetchWithAuth).mockImplementation((_url, init) =>
    init?.method === 'POST' ? post() : json({ items: candidates }),
  )
}

const posts = () =>
  vi
    .mocked(fetchWithAuth)
    .mock.calls.filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body)) }))

function open(onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CustomerTransferDialog customer={{ id: 'c1', name: 'Muster GmbH' }} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return onClose
}

const amountField = () => screen.findByRole('textbox', { name: new RegExp(deFinance.settlement.transfer.amount.replace(/[()]/g, '\\$&')) })
const shareField = (number: string) => screen.getByRole('textbox', { name: new RegExp(number) })
const submit = () => screen.getByRole('button', { name: deFinance.settlement.transfer.submit })
const fill = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } })
const reference = () => screen.getByRole('textbox', { name: new RegExp(`^${deFinance.settlement.transfer.reference}`) })

beforeEach(async () => {
  await i18n.changeLanguage('de')
  vi.mocked(fetchWithAuth).mockReset()
  toasts.success.mockReset()
  toasts.error.mockReset()
})

afterEach(cleanup)

describe('CustomerTransferDialog (AUT-4208)', () => {
  it('proposes the oldest invoice first and books the shares once for one amount, date and reference', async () => {
    answer()
    const onClose = open()
    fill(await amountField(), '120,00')

    expect(shareField('RE-1001')).toHaveValue('100,00')
    expect(shareField('RE-1002')).toHaveValue('20,00')
    fill(reference(), ' Sammelzahlung ')
    fireEvent.click(submit())
    fireEvent.click(submit())

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(posts()).toHaveLength(1)
    expect(posts()[0].url).toBe('/api/customers/c1/transfer-payments')
    expect(posts()[0].body).toMatchObject({
      amount: '120.00',
      reference: 'Sammelzahlung',
      allocations: [
        { invoiceId: 'a', amount: '100.00' },
        { invoiceId: 'b', amount: '20.00' },
      ],
    })
    expect(toasts.success).toHaveBeenCalledWith(deFinance.settlement.transfer.recorded)
  })

  it('lets the split be changed, blocks it while the shares miss the amount and proposes again for a new amount', async () => {
    answer()
    open()
    fill(await amountField(), '60,00')
    fill(reference(), 'Ref')
    fill(shareField('RE-1002'), '10,00')

    expect(submit()).toBeDisabled()
    expect(screen.getByText(t.disabled.sum)).toBeInTheDocument()
    fill(shareField('RE-1001'), '50,00')
    expect(submit()).toBeEnabled()

    fill(await amountField(), '30,00')
    expect(shareField('RE-1001')).toHaveValue('30,00')
    expect(shareField('RE-1002')).toHaveValue('')
  })

  it('keeps the dialog and shows the error when nothing was booked', async () => {
    answer(() => json({ code: 'TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING', message: 'x' }, 409))
    const onClose = open()
    fill(await amountField(), '10,00')
    fill(reference(), 'Ref')
    fireEvent.click(submit())

    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(deErrors.codes.TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING))
    expect(onClose).not.toHaveBeenCalled()
    expect(shareField('RE-1001')).toHaveValue('10,00')
  })

  it('asks back about an unusual booking date and books after confirming', async () => {
    let asked = false
    answer(() => {
      if (asked) return json({ invoiceIds: ['a'] }, 201)
      asked = true
      return json({ code: 'PAYMENT_CONFIRMATION_REQUIRED', paymentWarnings: [{ kind: 'OLD_DATE' }] }, 409)
    })
    const onClose = open()
    fill(await amountField(), '10,00')
    fill(reference(), 'Ref')
    fireEvent.click(submit())
    fireEvent.click(await screen.findByRole('button', { name: deFinance.settlement.check.confirm }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(posts().map((post) => post.body.confirmWarnings)).toEqual([undefined, true])
  })

  it('says so when the location has no open invoice of the customer', async () => {
    answer(undefined, [])
    open()
    expect(await screen.findByText(t.empty)).toBeInTheDocument()
  })

  it('offers to reload when the open invoices cannot be read', async () => {
    vi.mocked(fetchWithAuth).mockImplementationOnce(() => json({}, 500))
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent(t.loadFailed)
    answer()
    fireEvent.click(screen.getByRole('button', { name: t.retry }))
    expect(await amountField()).toBeInTheDocument()
  })

  it('speaks English too', async () => {
    i18n.addResourceBundle('en', 'finance', enFinance, true, true)
    await i18n.changeLanguage('en')
    answer()
    open()
    expect(await screen.findByRole('heading', { name: enFinance.receivables.customerPayment.title })).toBeInTheDocument()
    expect(await screen.findByText(enFinance.receivables.customerPayment.disabled.amount)).toBeInTheDocument()
  })
})
