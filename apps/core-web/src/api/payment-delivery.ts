import { useCallback, useRef, useState } from 'react'
import { isNetworkError } from '@/api/network-error'
import { SettlementMutationError } from '@/api/settlement-mutation-error'

/** `offline`: held back until the network returns. `checking`: the reply was lost, the state is being read. */
export type PaymentDeliveryPhase = 'offline' | 'checking' | null

/** The queued payment was withdrawn before it was sent. */
export class PaymentCancelledError extends Error {}

/** The reply was lost: the message says what the server knows about the payment. */
export class PaymentDeliveryError extends SettlementMutationError {}

type StateWithPayment = { payment: { idempotencyKey: string; status: string } | null }

function untilOnline(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onOnline = () => resolve()
    window.addEventListener('online', onOnline, { once: true })
    signal?.addEventListener('abort', () => {
      window.removeEventListener('online', onOnline)
      reject(new PaymentCancelledError())
    })
  })
}

/** Reads the state after a lost reply; the request is booked when the server knows its key. */
async function confirmBooking<T extends StateWithPayment>(
  idempotencyKey: string,
  readState: () => Promise<T>,
): Promise<T> {
  for (;;) {
    if (!navigator.onLine) await untilOnline()
    try {
      const state = await readState()
      const payment = state.payment
      if (payment?.idempotencyKey === idempotencyKey && payment.status !== 'REJECTED') return state
      throw new PaymentDeliveryError('settlement.errors.notBooked')
    } catch (error) {
      if (error instanceof PaymentDeliveryError) throw error
      if (navigator.onLine) throw new PaymentDeliveryError('settlement.errors.stateUnknown')
    }
  }
}

/**
 * Sends a payment over a bad network (AUT-3340): without a connection it waits (and can be cancelled),
 * and after a lost reply it asks the server instead of claiming a failure. It never sends twice.
 */
export function usePaymentDelivery() {
  const [phase, setPhase] = useState<PaymentDeliveryPhase>(null)
  const queuedRef = useRef<AbortController | null>(null)

  /** Withdraws a payment that is still waiting; false when there is none. */
  const cancel = useCallback(() => {
    const queued = queuedRef.current
    queuedRef.current = null
    queued?.abort()
    return Boolean(queued)
  }, [])

  const deliver = async <T extends StateWithPayment>({
    idempotencyKey,
    send,
    readState,
  }: {
    idempotencyKey: string
    send: () => Promise<T>
    readState: () => Promise<T>
  }): Promise<T & { confirmedAfterLostReply?: boolean }> => {
    try {
      if (!navigator.onLine) {
        queuedRef.current = new AbortController()
        setPhase('offline')
        await untilOnline(queuedRef.current.signal)
        queuedRef.current = null
        setPhase(null)
      }
      try {
        return await send()
      } catch (error) {
        if (!isNetworkError(error)) throw error
        setPhase('checking')
        return { ...(await confirmBooking(idempotencyKey, readState)), confirmedAfterLostReply: true }
      }
    } finally {
      setPhase(null)
    }
  }

  return { phase, cancel, deliver }
}
