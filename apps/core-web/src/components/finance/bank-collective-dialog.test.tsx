import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BankCollectiveOptions } from '@/api/useBankCollective'
import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { fetchWithAuth } from '@/api/client'
import deCommon from '../../../../../locales/de/common.json'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { BankCollectiveDialog } from './bank-collective-dialog'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/auth/use-scope-context-digest', () => ({ useScopeContextDigest: () => 'tenant-a' }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: toastError } }))

const t = deFinance.bankReconciliation.collective

const bill = (id: string, openAmount: string, discount = '0.00', preselected = true) => ({
  invoiceId: id, number: `ER-${id}`, dueDate: '2026-11-10', openAmount, discount, preselected, hold: null,
})

const OPTIONS: BankCollectiveOptions = {
  vendors: [{ vendorId: 'v1', name: 'Teile GmbH' }],
  vendorId: 'v1',
  preselection: 'DUE_DAY',
  canOverrideSkonto: false,
  bills: [bill('1', '100.00'), bill('2', '200.00')],
  credits: [{ creditNoteId: 'c1', number: 'GS-1', remainingAmount: '20.00', preselected: true }],
}

const transaction = (amount: string) =>
  ({ id: 'tx-1', amount, version: 1, remitter_name: 'Teile GmbH' }) as BankTransactionItem

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const onOpenChange = vi.fn()

function renderDialog(amount: string, options: BankCollectiveOptions = OPTIONS, confirm = json({})) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
    String(url).includes('/confirm-collective') ? confirm.clone() : json(options),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BankCollectiveDialog transaction={transaction(amount)} open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  )
}

const bookButton = () => screen.findByRole('button', { name: t.book })
const sentBody = () => {
  const call = vi.mocked(fetchWithAuth).mock.calls.find(([url]) => String(url).includes('/confirm-collective'))
  return JSON.parse(String(call?.[1]?.body))
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('BankCollectiveDialog (AUT-4617)', () => {
  it('shows the sum and books the ticked bills and the credit in one request', async () => {
    renderDialog('280.00')
    fireEvent.click(await bookButton())

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(screen.getByTestId('bank-collective-sum').textContent).toContain('280,00')
    expect(sentBody()).toEqual({
      expectedVersion: 1,
      vendorId: 'v1',
      bills: [
        { invoiceId: '1', openAmount: '100.00' },
        { invoiceId: '2', openAmount: '200.00' },
      ],
      credits: [{ creditNoteId: 'c1', remainingAmount: '20.00' }],
    })
  })

  it('blocks a sum that differs by 12,00 and shows the difference', async () => {
    renderDialog('268.00')

    expect(await bookButton()).toHaveProperty('disabled', true)
    expect(screen.getByTestId('disabled-reason').textContent).toContain('12,00')
    expect(screen.getByTestId('bank-collective-difference').textContent).toContain('12,00')
  })

  it('writes off a rest up to 0,05 only with a reason', async () => {
    renderDialog('279.97')
    expect(await bookButton()).toHaveProperty('disabled', true)

    type(`${t.restReason}`, 'Rundung')
    fireEvent.click(await bookButton())

    await waitFor(() => expect(onOpenChange).toHaveBeenCalled())
    expect(sentBody().restReason).toBe('Rundung')
  })

  it('pays one bill in part with an entered amount', async () => {
    renderDialog('130.00')
    await bookButton()
    type(`${t.partAmount} ER-2`, '50')
    fireEvent.click(await bookButton())

    await waitFor(() => expect(onOpenChange).toHaveBeenCalled())
    expect(sentBody().bills[1]).toEqual({ invoiceId: '2', openAmount: '200.00', amount: '50.00' })
  })

  it('does not let a role without the override deviate from the discount terms', async () => {
    renderDialog('277.00')
    await bookButton()
    type(`${t.discount} ER-1`, '3')

    expect((await bookButton()).hasAttribute('disabled')).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(t.problem.notAllowed)
  })

  it('asks for a note when the override deviates', async () => {
    renderDialog('277.00', { ...OPTIONS, canOverrideSkonto: true })
    await bookButton()
    type(`${t.discount} ER-1`, '3')
    type(t.skontoNote, 'Vereinbart')
    fireEvent.click(await bookButton())

    await waitFor(() => expect(onOpenChange).toHaveBeenCalled())
    expect(sentBody().skontoNote).toBe('Vereinbart')
  })

  it('marks a held bill and books it only with a note (AUT-4911)', async () => {
    const hold = { reason: 'WRONG_PRICE' as const, note: null, until: null, held_amount: '50.00', payable_amount: '150.00' }
    renderDialog('300.00', { ...OPTIONS, credits: [], bills: [bill('1', '100.00'), { ...bill('2', '200.00', '0.00', false), hold }] })
    await bookButton()
    expect(screen.getByTestId('purchase-bill-hold-mark').textContent).toContain(deFinance.purchaseBills.hold.reasons.WRONG_PRICE)
    expect(screen.getByRole('checkbox', { name: /ER-2/ }).getAttribute('aria-checked')).toBe('false')

    fireEvent.click(screen.getByRole('checkbox', { name: /ER-2/ }))
    expect(screen.getByTestId('disabled-reason').textContent).toBe(t.problem.holdNote)
    type(deFinance.purchaseBills.hold.bankNote, 'Lief schon')
    fireEvent.click(await bookButton())

    await waitFor(() => expect(onOpenChange).toHaveBeenCalled())
    expect(sentBody().holdNote).toBe('Lief schon')
  })

  it('names the bill somebody else paid and stays open', async () => {
    renderDialog('280.00', OPTIONS, json({ code: 'BANK_COLLECTIVE_BILL_CHANGED', number: 'ER-2', message: 'x' }, 409))
    fireEvent.click(await bookButton())

    const expected = deErrors.codes.BANK_COLLECTIVE_BILL_CHANGED.replace('{{number}}', 'ER-2')
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expected))
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('asks to tick bills when nothing is preselected', async () => {
    renderDialog('280.00', {
      ...OPTIONS,
      preselection: 'NONE',
      bills: [bill('1', '100.00', '0.00', false)],
      credits: [],
    })

    expect(await bookButton()).toHaveProperty('disabled', true)
    expect(screen.getByText(t.preselection.NONE)).toBeTruthy()
    expect(screen.getByTestId('disabled-reason').textContent).toBe(t.problem.noBills)
  })

  it('says so when no supplier has an open bill', async () => {
    renderDialog('280.00', { ...OPTIONS, vendors: [], vendorId: null, bills: [], credits: [] })

    expect((await screen.findByText(t.noOpenBills)).textContent).toBe(t.noOpenBills)
    expect(screen.queryByRole('button', { name: t.book })).toBeNull()
  })

  it('offers a retry when loading fails', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => json({ message: 'x' }, 500))
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <BankCollectiveDialog transaction={transaction('1.00')} open onOpenChange={onOpenChange} />
      </QueryClientProvider>,
    )

    expect((await screen.findByRole('alert')).textContent).toContain(t.loadFailed)
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.retry }))

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(2))
  })
})
