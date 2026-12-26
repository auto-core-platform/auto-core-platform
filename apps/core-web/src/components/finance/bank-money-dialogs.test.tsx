import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { fetchWithAuth } from '@/api/client'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import { BankCustomerMoneyDialog } from './bank-customer-money-dialog'
import { BankIgnoreReasonDialog } from './bank-ignore-reason-dialog'
import { BankIgnoreRulesDialog } from './bank-ignore-rules-dialog'
import { bonusSubmitState, bonusTotal } from './bank-supplier-bonus'
import { BankSupplierBonusDialog } from './bank-supplier-bonus-dialog'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/auth/use-scope-context-digest', () => ({ useScopeContextDigest: () => 'tenant-a' }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: { id: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'c1' })}>
      pick-customer
    </button>
  ),
}))
vi.mock('@/components/purchase-invoices/VendorCombobox', () => ({
  VendorCombobox: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange('v1')}>
      pick-vendor
    </button>
  ),
}))

const money = deFinance.bankReconciliation.money
const bonus = deFinance.bankReconciliation.bonus
const rules = deFinance.bankReconciliation.rules
const ignore = deFinance.bankReconciliation.ignoreDialog

const transaction = (over: Partial<BankTransactionItem> = {}) =>
  ({
    id: 'tx-1',
    version: 3,
    amount: '250.00',
    booking_date: '2026-03-02',
    reference_text: 'Spende',
    ...over,
  }) as BankTransactionItem

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

type Handler = (url: string, init?: RequestInit) => Response | undefined
function serve(handler: Handler) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => handler(String(url), init) ?? json({}))
}

function show(node: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>,
  )
}

const bodyOf = (part: string) => {
  const call = vi.mocked(fetchWithAuth).mock.calls.find(([url]) => String(url).includes(part))
  return JSON.parse(String(call?.[1]?.body))
}

const onOpenChange = vi.fn()

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('BankCustomerMoneyDialog (AUT-2925)', () => {
  const orders = { items: [{ id: 'so-1', kind: 'SALES_ORDER', label: 'AU-7' }] }

  it('needs a customer, then keeps the money as credit by default', async () => {
    serve((url) => (url.includes('/orders') ? json(orders) : undefined))
    show(<BankCustomerMoneyDialog transaction={transaction()} open onOpenChange={onOpenChange} />)

    const submit = screen.getByRole('button', { name: money.keepAsCredit })
    expect(submit).toBeDisabled()
    expect(screen.getByText(money.chooseCustomer)).toBeInTheDocument()

    fireEvent.click(screen.getByText('pick-customer'))
    expect(screen.queryByText(money.chooseCustomer)).not.toBeInTheDocument()
    fireEvent.click(submit)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodyOf('/customer-credit')).toEqual({ expectedVersion: 3, customerId: 'c1' })
    expect(toast.success).toHaveBeenCalledWith(money.creditDone)
  })

  it('asks for the order when the payment text names a down payment', () => {
    serve(() => undefined)
    show(
      <BankCustomerMoneyDialog
        transaction={transaction({ reference_text: 'Anzahlung Winterreifen' })}
        open
        onOpenChange={onOpenChange}
      />,
    )
    expect(screen.getByTestId('bank-money-order-hint')).toHaveTextContent(money.orderHint)
  })

  it('shows the server message and stays open when saving fails', async () => {
    serve((url) => (url.includes('/customer-credit') ? json({ message: 'Zeile ist bereits gebucht' }, 409) : undefined))
    show(<BankCustomerMoneyDialog transaction={transaction()} open onOpenChange={onOpenChange} />)
    fireEvent.click(screen.getByText('pick-customer'))
    fireEvent.click(screen.getByRole('button', { name: money.keepAsCredit }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe('bonusSubmitState (AUT-2925)', () => {
  const base = { vendorId: 'v1', chosen: [], lines: [{ rate: '20', amount: '950' }], number: 'B-1', hasDocument: true, amount: '950.00' }

  it('is complete with document, number, rate and matching sum', () => {
    expect(bonusSubmitState(base)).toBeNull()
  })

  it.each([
    ['vendor', { vendorId: '' }],
    ['document', { hasDocument: false }],
    ['number', { number: ' ' }],
    ['rate', { lines: [{ rate: '', amount: '950' }] }],
    ['sum', { lines: [{ rate: '20', amount: '949,99' }] }],
  ] as const)('names %s as missing', (blocker, patch) => {
    expect(bonusSubmitState({ ...base, ...patch })).toBe(blocker)
  })

  it('adds picked credit notes and typed tax lines in cents', () => {
    expect(bonusTotal([{ total_amount: '0.10' }], [{ rate: '20', amount: '0,20' }, { rate: '', amount: '' }])).toBe(0.3)
  })
})

describe('BankSupplierBonusDialog (AUT-2925)', () => {
  const note = {
    id: 'n1',
    credit_number: 'GS-9',
    total_amount: '950.00',
    remaining_amount: '950.00',
    tax_rate: '20.00',
  }
  const list = { data: [note], meta: { page: 1, hasMore: false }, open_total: '950.00' }

  it('books an open credit note of the supplier that matches the transfer', async () => {
    serve((url) => (url.includes('/api/vendor-credit-notes?') ? json(list) : undefined))
    show(<BankSupplierBonusDialog transaction={transaction({ amount: '950.00' })} open onOpenChange={onOpenChange} />)

    expect(screen.getByRole('button', { name: bonus.save })).toBeDisabled()
    expect(screen.getByText(bonus.reasons.vendor)).toBeInTheDocument()
    fireEvent.click(screen.getByText('pick-vendor'))
    fireEvent.click(await screen.findByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: bonus.save }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodyOf('/supplier-bonus')).toEqual({ expectedVersion: 3, creditNoteIds: ['n1'] })
  })

  const empty = { data: [], meta: { page: 1, hasMore: false }, open_total: '0.00' }
  const pdf = new File(['%PDF-1.4'], 'bonus.pdf', { type: 'application/pdf' })

  async function fillDocument(secondRate: string) {
    fireEvent.click(screen.getByText('pick-vendor'))
    fireEvent.change(await screen.findByLabelText(bonus.number), { target: { value: 'B-7' } })
    fireEvent.change(screen.getByLabelText(bonus.document), { target: { files: [pdf] } })
    fireEvent.click(screen.getByRole('button', { name: bonus.addRate }))
    const [rate1, rate2] = screen.getAllByLabelText(bonus.rate)
    const [gross1, gross2] = screen.getAllByLabelText(bonus.gross)
    fireEvent.change(rate1, { target: { value: '20' } })
    fireEvent.change(gross1, { target: { value: '600' } })
    fireEvent.change(rate2, { target: { value: secondRate } })
    fireEvent.change(gross2, { target: { value: '350' } })
  }

  const posts = () => vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'POST')

  it('sends the document and both rates as one request and keeps the input when the server refuses a line', async () => {
    let refuse = true
    serve((url, init) => {
      if (url.includes('/api/vendor-credit-notes?')) return json(empty)
      if (init?.method !== 'POST') return undefined
      return refuse ? json({ message: 'Steuersatz nicht erlaubt' }, 422) : json({})
    })
    show(<BankSupplierBonusDialog transaction={transaction({ amount: '950.00' })} open onOpenChange={onOpenChange} />)
    await fillDocument('11')
    fireEvent.click(screen.getByRole('button', { name: bonus.save }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByLabelText(bonus.number)).toHaveValue('B-7')

    refuse = false
    fireEvent.change(screen.getAllByLabelText(bonus.rate)[1], { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: bonus.save }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))

    // No credit note is created on its own: each attempt is exactly one request.
    expect(posts().map(([url]) => url)).toEqual([
      '/api/bank-reconciliation/transactions/tx-1/supplier-bonus-document',
      '/api/bank-reconciliation/transactions/tx-1/supplier-bonus-document',
    ])
    const form = posts()[1][1]?.body as FormData
    expect(JSON.parse(String(form.get('lines')))).toEqual([
      { amount: 600, taxRate: 20 },
      { amount: 350, taxRate: 10 },
    ])
    expect(form.get('creditNumber')).toBe('B-7')
    expect((form.get('file') as File).name).toBe('bonus.pdf')
  })

  it('refuses a tax rate entered twice before anything is sent', async () => {
    serve((url) => (url.includes('/api/vendor-credit-notes?') ? json(empty) : undefined))
    show(<BankSupplierBonusDialog transaction={transaction({ amount: '950.00' })} open onOpenChange={onOpenChange} />)
    await fillDocument('20')

    expect(screen.getByRole('button', { name: bonus.save })).toBeDisabled()
    expect(screen.getByText(bonus.reasons.rateRepeated)).toBeInTheDocument()
    expect(posts()).toHaveLength(0)
  })
})

describe('BankIgnoreRulesDialog (AUT-2925)', () => {
  const rule = { id: 'r1', counterpartyName: 'Versicherung AG', ibanLast4: '1234', isCredit: true, reason: 'Versicherung' }

  it('says when there are no rules', async () => {
    serve(() => json({ items: [] }))
    show(<BankIgnoreRulesDialog open onOpenChange={onOpenChange} />)
    expect(await screen.findByText(rules.empty)).toBeInTheDocument()
  })

  it('says when the rules cannot be loaded', async () => {
    serve(() => json({ message: 'Forbidden' }, 403))
    show(<BankIgnoreRulesDialog open onOpenChange={onOpenChange} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(rules.loadFailed)
  })

  it('changes the reason and deletes a rule', async () => {
    serve((_url, init) => (init?.method === 'PATCH' || init?.method === 'DELETE' ? json({}) : json({ items: [rule] })))
    show(<BankIgnoreRulesDialog open onOpenChange={onOpenChange} />)

    fireEvent.click(await screen.findByRole('button', { name: rules.edit.replace('{{name}}', 'Versicherung AG') }))
    fireEvent.change(screen.getByLabelText(ignore.customLabel), { target: { value: 'Leasing' } })
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.save }))
    await waitFor(() => expect(bodyOf('/ignore-rules/r1')).toEqual({ reason: 'Leasing' }))

    fireEvent.click(screen.getByRole('button', { name: rules.delete.replace('{{name}}', 'Versicherung AG') }))
    await waitFor(() =>
      expect(vi.mocked(fetchWithAuth).mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true),
    )
  })
})

describe('BankIgnoreReasonDialog rule (AUT-2925)', () => {
  const onSubmit = vi.fn()

  it('offers "always" only with a known IBAN and passes the choice on', () => {
    show(<BankIgnoreReasonDialog open canRemember onOpenChange={onOpenChange} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(ignore.reasons.reimbursement) }))
    fireEvent.click(screen.getByRole('checkbox', { name: ignore.remember }))
    fireEvent.click(screen.getByRole('button', { name: ignore.confirm }))
    expect(onSubmit).toHaveBeenCalledWith(ignore.reasons.reimbursement, true)
  })

  it('has no rule checkbox without an IBAN', () => {
    show(<BankIgnoreReasonDialog open onOpenChange={onOpenChange} onSubmit={onSubmit} />)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })
})
