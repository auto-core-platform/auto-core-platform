import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { infiniteListQueryOptions } from '@/lib/infinite-list-query'
import { receivablesKeys } from './receivables'
import { refreshReceivables } from './receivables-refresh'
import { useConfirmBankReturn, useConfirmBankTransaction, useUndoBankTransaction } from './useBankReconciliation'
import { useOffsetCredit, usePayoutCredit, useReverseCreditMovement } from './useCreditMovements'
import { useChangeCollectiveRecipient } from './collective-invoice'
import { creditNoteKeys, useFinalizeCreditNote, useReverseCreditNote } from './useCreditNotes'
import { useCancelFiscalReceipt, useReconcileSettlement, useRecordSettlement } from './useInvoiceSettlement'
import { useRecordTransferPayment, useReverseTransferPayment } from './useTransferPayments'
import { useReverseVehicleSale } from './vehicle-stock'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => null }))

const LIST_KEY = receivablesKeys.invoices({}, {}, undefined)
const SUMMARY_KEY = receivablesKeys.summary({ customerId: 'c-1' }, undefined)
const list = (outstanding: string) => ({ pages: [{ data: [{ id: 'inv-1', outstanding }], meta: {} }], pageParams: [undefined] })

function seeded() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  client.setQueryData(LIST_KEY, list('700.00'))
  client.setQueryData(SUMMARY_KEY, { totalOutstanding: '700.00' })
  return client
}

describe('refreshReceivables (AUT-4203)', () => {
  it('drops unmounted rows and totals, so the next visit reads them again', () => {
    const client = seeded()
    refreshReceivables(client)
    expect(client.getQueryData(LIST_KEY)).toBeUndefined()
    expect(client.getQueryData(SUMMARY_KEY)).toBeUndefined()
  })

  it('reads a mounted static list again instead of only flagging it', async () => {
    const client = seeded()
    const queryFn = vi.fn().mockResolvedValue(list('100.00').pages[0])
    const observer = new QueryObserver(client, { ...infiniteListQueryOptions(), queryKey: LIST_KEY, queryFn })
    const unsubscribe = observer.subscribe(() => {})
    refreshReceivables(client)
    await waitFor(() => expect(client.getQueryData(LIST_KEY)).toEqual(list('100.00')))
    expect(client.getQueryState(LIST_KEY)?.isInvalidated).toBe(false)
    unsubscribe()
  })
})

type Run = () => { mutateAsync: (input: never) => Promise<unknown> }

const bank = { transactionId: 't-1', expectedVersion: 1 }
const movement = { paymentId: 'p-1', reason: 'x' }
const booking = { bookingDate: '2026-01-02', amount: '10.00' }

const BOOKINGS: [string, Run, unknown][] = [
  ['records a transfer', () => useRecordTransferPayment('inv-1'), { ...booking, reference: 'r' }],
  ['reverses a transfer', () => useReverseTransferPayment('inv-1'), movement],
  ['records a card payment', () => useRecordSettlement('inv-1'), { method: 'CARD' }],
  ['reconciles a card payment', () => useReconcileSettlement('inv-1', 'key-1'), undefined],
  ['cancels a fiscal receipt', () => useCancelFiscalReceipt('inv-1'), 'f-1'],
  ['pays out credit', () => usePayoutCredit('inv-1'), { ...booking, reference: 'r' }],
  ['offsets credit', () => useOffsetCredit('inv-1'), { ...booking, targetInvoiceId: 'inv-2' }],
  ['reverses a credit booking', () => useReverseCreditMovement('inv-1'), movement],
  ['finalizes a credit note', () => useFinalizeCreditNote(), { id: 'cn-1', payload: {} }],
  ['confirms a bank match', () => useConfirmBankTransaction(), { ...bank, invoiceId: 'inv-1' }],
  ['undoes a bank match', () => useUndoBankTransaction(), bank],
  ['confirms a return debit', () => useConfirmBankReturn(), { ...bank, originalTransactionId: 't-0' }],
  ['reverses a vehicle sale', () => useReverseVehicleSale(), { id: 'sale-1' }],
]

describe('every booking refreshes the open items (AUT-4203)', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => new Response('{}', { status: 200 }))
  })

  it.each(BOOKINGS)('%s', async (_name, useBooking, input) => {
    const client = seeded()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(useBooking, { wrapper })
    await act(async () => {
      await result.current.mutateAsync(input as never)
    })
    expect(client.getQueryData(LIST_KEY)).toBeUndefined()
    expect(client.getQueryData(SUMMARY_KEY)).toBeUndefined()
  })
})

describe('a refused credit note step reads the note again (AUT-4541)', () => {
  const STEPS: [string, Run, unknown][] = [
    ['finalizing', () => useFinalizeCreditNote(), { id: 'cn-1', payload: {} }],
    ['reversing', () => useReverseCreditNote(), { id: 'cn-1', payload: {} }],
    ['changing the recipient', () => useChangeCollectiveRecipient(), { creditNoteId: 'cn-1', recipientCustomerId: 'c-2' }],
  ]

  it.each(STEPS)('%s', async (_name, useStep, input) => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => new Response('{"statusCode":409}', { status: 409 }))
    const client = seeded()
    client.setQueryData(creditNoteKeys.detail('cn-1'), { id: 'cn-1' })
    client.setQueryData(['sales-orders', 'x'], {})
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(useStep, { wrapper })
    await act(async () => {
      await expect(result.current.mutateAsync(input as never)).rejects.toThrow()
    })
    expect(client.getQueryState(creditNoteKeys.detail('cn-1'))?.isInvalidated).toBe(true)
    expect(client.getQueryState(['sales-orders', 'x'])?.isInvalidated).toBe(true)
  })
})
