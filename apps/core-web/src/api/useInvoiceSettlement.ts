import type { components } from './generated/openapi'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { getApiErrorBody } from '@/api/api-error'
import { fetchWithAuth } from '@/api/client'
import { refreshReceivables } from '@/api/receivables-refresh'
import { generateId } from '@/lib/id'
import { createHttpError, getErrorMessage } from '@/lib/error-utils'
import { invoiceKeys } from '@/api/sales'
import { usePaymentDelivery } from '@/api/payment-delivery'
import { SettlementMutationError, type SettlementMutationErrorKey } from '@/api/settlement-mutation-error'

export type FiscalisationBlocker = 'ACP_COUNTRY' | 'ACP_VAT_RATE' | 'ACP_REGISTER_NOT_READY' | 'ACP_TEST_REGISTER'

export { SettlementMutationError }

const SETTLEMENT_HTTP_FALLBACK: Record<SettlementMutationErrorKey, string> = {
  'settlement.errors.recordFailed': 'Settlement failed',
  'settlement.errors.reconcileFailed': 'Reconciliation failed',
  'settlement.errors.cancellationFailed': 'Cancellation failed',
  'settlement.errors.missingIdempotencyKey': 'Missing settlement idempotency key',
  'settlement.errors.notBooked': 'Payment not booked',
  'settlement.errors.stateUnknown': 'Payment state unknown',
}

/** Throws with `response.data.code` preserved for `getErrorMessage`, or a finance fallback key. */
export function throwIfSettlementResponseNotOk(
  response: Response,
  body: unknown,
  fallbackKey: SettlementMutationErrorKey,
): void {
  if (response.ok) {
    return
  }
  const data = getApiErrorBody({ response: { status: response.status, data: body } })
  if (typeof data?.code === 'string' && data.code.length > 0) {
    const synthetic = { response: { status: response.status, data } }
    const message = getErrorMessage(synthetic, SETTLEMENT_HTTP_FALLBACK[fallbackKey])
    throw createHttpError(message, response.status, data)
  }
  throw new SettlementMutationError(fallbackKey)
}

export type FiscalReceiptSummary = {
  id: string
  providerReceiptId: string
  receiptType: string
  state: string
  receiptNumber: string | null
  timeSignature: number | null
  cashRegisterSerialNumber: string | null
  qrCodeData: string | null
  signed: boolean | null
  hints: string[] | null
  providerRequestId: string | null
}

export type SettlementPaymentSummary = {
  id: string
  idempotencyKey: string
  status: string
  method: string
  amount: string
  currency: string
  externalReceiptNumber: string | null
  externalReceiptDate: string | null
  recordedByName?: string | null
  fiscalReceipts: FiscalReceiptSummary[]
}

/** One bank allocation of the payment history; only date, amount and internal reference (no payer data). */
export type BankPaymentHistoryItem = {
  id: string
  method: string
  status: 'SETTLED' | 'REVERSED' | string
  amount: string
  currency: string
  /** A reservation deposit credited to the invoice (AUT-4444). */
  deposit?: boolean
  bookingDate: string | null
  reference: string | null
  /** Bank transaction of the payment and its current status, for the deep link (AUT-2931). */
  bankTransactionId?: string | null
  bankTransactionStatus?: string | null
  /** Transfer recorded by hand without a bank statement (AUT-2640). */
  manual?: boolean
  reversalReason?: string | null
  /** Rest written off together with this allocation (AUT-2915). */
  writeOff?: components['schemas']['PaymentWriteOffDto']
  /** Who reversed a cash or card payment (AUT-3319). */
  reversedByName?: string | null
  /** Credit payouts only: how it was paid; null = not recorded (AUT-4490). */
  payoutWay?: string | null
  /** A signed register movement: corrected in the cash book, never reversed here (AUT-4490). */
  viaRegister?: boolean
}

export type SettlementResponse = {
  invoiceId: string
  invoiceStatus: string
  /** AUT-4499: money is taken in the register dialog (German TSE, or an Austrian register). */
  usesCashRegister?: boolean
  rksvMode?: 'OFF' | 'UNKNOWN' | 'REQUIRED_EXTERNAL_KASSE' | 'REQUIRED_ACP_RKSV' | 'REQUIRED_ACP_TSE'
  siteTimezone?: string
  /** Why ACP's own register cannot take cash or card for this invoice (AUT-4344). GET only. */
  fiscalisationBlocker?: FiscalisationBlocker | null
  /** Gross minus finalized credit notes minus settled payments; set on GET only. */
  outstanding?: string
  /** Customer credit of this invoice (AUT-2945); the cap for a payout or offset. GET only. */
  invoiceCredit?: string
  payment: SettlementPaymentSummary | null
  bankPayments?: BankPaymentHistoryItem[]
  /** Part of the invoice written off as bad debt; money for it may still come in (AUT-4237). GET only. */
  badDebtOpen?: string
  /** False where nothing can be written off, as on a down-payment invoice. GET only. */
  badDebtPossible?: boolean
  badDebts?: components['schemas']['BadDebtEntryDto'][]
  /** Set by the client when the reply was lost and the server confirmed the booking (AUT-3340). */
  confirmedAfterLostReply?: boolean
}

export const invoiceSettlementKeys = {
  detail: (invoiceId: string) => [...invoiceKeys.detail(invoiceId), 'settlement'] as const,
  badDebtPreview: (invoiceId: string, amount: string | undefined) =>
    [...invoiceKeys.detail(invoiceId), 'bad-debt-preview', amount ?? ''] as const,
  creditPayoutOptions: (invoiceId: string) => [...invoiceKeys.detail(invoiceId), 'settlement', 'payout-options'] as const,
  creditOffsetCandidates: (invoiceId: string) =>
    [...invoiceKeys.detail(invoiceId), 'settlement', 'credit-offset-candidates'] as const,
}

export async function fetchSettlement(invoiceId: string): Promise<SettlementResponse> {
  const response = await fetchWithAuth(`/api/invoices/${invoiceId}/settlement`, {
    credentials: 'include',
  })
  if (!response.ok) {
    throw new Error('Failed to load settlement')
  }
  return response.json() as Promise<SettlementResponse>
}

type Attempt = { key: string; failed: boolean }

function isFinalPayment(payment: SettlementPaymentSummary | null | undefined): boolean {
  return ['SETTLED', 'SETTLED_EXTERNAL', 'REJECTED', 'REVERSED'].includes(payment?.status ?? '')
}

/** Only a failed attempt is resolved by a reload; one still on its way is answered by its own reply. */
function confirmsAttempt(
  payment: SettlementPaymentSummary | null | undefined,
  attempt: Attempt,
): payment is SettlementPaymentSummary {
  return attempt.failed && payment?.idempotencyKey === attempt.key
}

/**
 * The key of the next record request. A sent request without an answer stays unresolved: its key is kept, so a
 * second click is a replay and not a second payment (AUT-3340). It is resolved when the server shows it.
 */
function useStableSettlementIdempotencyKey(
  invoiceId: string,
  payment: SettlementPaymentSummary | null | undefined,
  onBookedLater: ((payment: SettlementPaymentSummary) => void) | undefined,
) {
  const keyRef = useRef(generateId())
  const attemptRef = useRef<Attempt | null>(null)
  const bookedRef = useRef(onBookedLater)
  // A failure re-checks the payment already on screen: the reload may bring nothing new.
  const [failures, setFailures] = useState(0)
  useEffect(() => {
    bookedRef.current = onBookedLater
  })
  useEffect(() => {
    keyRef.current = generateId()
    attemptRef.current = null
  }, [invoiceId])
  useEffect(() => {
    const attempt = attemptRef.current
    if (!attempt) {
      if (isFinalPayment(payment)) keyRef.current = generateId()
      return
    }
    if (!confirmsAttempt(payment, attempt)) return
    attemptRef.current = null
    keyRef.current = generateId()
    if (payment.status !== 'REJECTED') bookedRef.current?.(payment)
  }, [payment, failures])

  return useMemo(
    () => ({
      next: () => keyRef.current,
      sent: (key: string) => {
        keyRef.current = key
        attemptRef.current = { key, failed: false }
      },
      answered: () => {
        attemptRef.current = null
        // The next part payment is a new request, even before the refetch arrives.
        keyRef.current = generateId()
      },
      failed: () => {
        if (!attemptRef.current) return
        attemptRef.current.failed = true
        setFailures((count) => count + 1)
      },
    }),
    [],
  )
}

/** Loads the settlement only for members who may read it (`invoice.settlement.read`); others never hit the endpoint. */
export function useInvoiceSettlement(invoiceId: string | undefined) {
  const canRead = can(useAccess(), 'invoice.settlement.read')
  return useQuery({
    queryKey: invoiceId ? invoiceSettlementKeys.detail(invoiceId) : ['invoice-settlement', 'missing'],
    queryFn: () => fetchSettlement(invoiceId!),
    enabled: Boolean(invoiceId) && canRead,
  })
}

export type RecordSettlementInput = {
  method: 'CASH' | 'CARD'
  /** Part amount (`200.00`); omitted, the whole open amount is collected. */
  amount?: string
  externalReceiptNumber?: string
  externalReceiptDate?: string
  /** Book although the API asked back about date or receipt number (AUT-3327). */
  confirmWarnings?: boolean
}

/** One record request; the same key with the same values is answered with the first booking. */
export async function postSettlement(
  invoiceId: string,
  input: RecordSettlementInput & { idempotencyKey: string },
): Promise<SettlementResponse> {
  const response = await fetchWithAuth(`/api/invoices/${invoiceId}/settlement`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      idempotencyKey: input.idempotencyKey,
      method: input.method,
      amount: input.amount,
      externalReceiptNumber: input.externalReceiptNumber,
      externalReceiptDate: input.externalReceiptDate,
      confirmWarnings: input.confirmWarnings,
    }),
  })
  const body = (await response.json().catch(() => ({}))) as SettlementResponse & { message?: string }
  throwIfSettlementResponseNotOk(response, body, 'settlement.errors.recordFailed')
  return body
}

export function useRecordSettlement(
  invoiceId: string,
  /** A failed attempt turned out to be booked once the settlement was reloaded. */
  onBookedLater?: (result: SettlementResponse) => void,
) {
  const queryClient = useQueryClient()
  const { data } = useInvoiceSettlement(invoiceId)
  const idempotency = useStableSettlementIdempotencyKey(
    invoiceId,
    data?.payment,
    data && onBookedLater ? () => onBookedLater({ ...data, confirmedAfterLostReply: true }) : undefined,
  )

  const delivery = usePaymentDelivery()
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
    void queryClient.invalidateQueries({ queryKey: invoiceSettlementKeys.detail(invoiceId) })
    refreshReceivables(queryClient)
  }

  const mutation = useMutation({
    // AUT-3340: offline is handled by the delivery, which says so instead of pausing silently.
    networkMode: 'always',
    mutationKey: [...invoiceKeys.all, 'settlement', 'record'],
    mutationFn: async (input: RecordSettlementInput) => {
      const idempotencyKey = idempotency.next()
      return delivery.deliver<SettlementResponse>({
        idempotencyKey,
        readState: () => fetchSettlement(invoiceId),
        send: async () => {
          idempotency.sent(idempotencyKey)
          return postSettlement(invoiceId, { ...input, idempotencyKey })
        },
      })
    },
    onSuccess: (result) => {
      idempotency.answered()
      refresh()
      return result
    },
    // The page must show the true state after a failed or unconfirmed payment too.
    onError: () => {
      idempotency.failed()
      refresh()
    },
  })
  return { ...mutation, phase: delivery.phase, cancelQueued: delivery.cancel }
}

export function useReconcileSettlement(invoiceId: string, idempotencyKey: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'settlement', 'reconcile'],
    mutationFn: async () => {
      if (!idempotencyKey) {
        throw new SettlementMutationError('settlement.errors.missingIdempotencyKey')
      }
      const response = await fetchWithAuth(`/api/invoices/${invoiceId}/settlement/reconcile`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey }),
      })
      const body = (await response.json().catch(() => ({}))) as SettlementResponse & {
        message?: string
      }
      throwIfSettlementResponseNotOk(response, body, 'settlement.errors.reconcileFailed')
      return body
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.detail(invoiceId) })
      void queryClient.invalidateQueries({ queryKey: invoiceSettlementKeys.detail(invoiceId) })
      refreshReceivables(queryClient)
    },
  })
}

export function useCancelFiscalReceipt(invoiceId: string) {
  const queryClient = useQueryClient()
  const cancelKeyRef = useRef(generateId())

  return useMutation({
    mutationKey: [...invoiceKeys.all, 'settlement', 'cancel-fiscal'],
    mutationFn: async (fiscalReceiptId: string) => {
      const response = await fetchWithAuth(`/api/fiscal-receipts/${fiscalReceiptId}/cancellation`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: cancelKeyRef.current }),
      })
      const body = (await response.json().catch(() => ({}))) as SettlementResponse & {
        message?: string
      }
      throwIfSettlementResponseNotOk(response, body, 'settlement.errors.cancellationFailed')
      return body
    },
    onSuccess: () => {
      cancelKeyRef.current = generateId()
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.detail(invoiceId) })
      void queryClient.invalidateQueries({ queryKey: invoiceSettlementKeys.detail(invoiceId) })
      refreshReceivables(queryClient)
    },
  })
}

export function settlementSuccessToastMessageKey(
  paymentStatus: string | undefined,
): 'settlement.toast.recorded' | null {
  if (paymentStatus === 'SETTLED' || paymentStatus === 'SETTLED_EXTERNAL') {
    return 'settlement.toast.recorded'
  }
  return null
}
