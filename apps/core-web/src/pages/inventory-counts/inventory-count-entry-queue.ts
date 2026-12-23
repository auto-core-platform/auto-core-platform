import { isNetworkError } from '@/api/network-error'
import { isRequestTimeoutError } from '@/api/request-timeout'
import { normalizeApiError } from '@/api/api-error'

/**
 * AUT-3167: entered quantities are kept on the device until the server has them. Every entry carries its own id,
 * so resending it after a lost answer writes nothing twice.
 */
export type QueuedCountEntry = {
  id: string
  lineId: string
  sku: string
  locationCode: string
  quantity: number
  /** The count time the counter chose for a count sheet, if any. */
  sessionCountedAt?: string
  capturedAt: string
  /** A send got no answer; later sends state when the quantity was counted. */
  attempted?: boolean
  /** Set when the server refused a resend: the quantity stays visible until it is discarded. */
  error?: string
}

export type CountEntryDraft = Pick<QueuedCountEntry, 'lineId' | 'sku' | 'locationCode' | 'quantity' | 'sessionCountedAt'>
export type CountEntryRequest = { lineId: string; quantity: number; countedAt?: string; clientEntryId: string; queued?: boolean }
export type CountEntrySend = (request: CountEntryRequest) => Promise<unknown>
export type SubmitOutcome = 'saved' | 'queued'
export type CountEntryQueueState = { items: readonly QueuedCountEntry[]; unreachable: boolean; persisted: boolean }

/** An entry that waited this long is sent with the time it was counted at, not the time it arrives. */
const LATE_AFTER_MS = 5_000

type Waiter = { resolve: (outcome: SubmitOutcome) => void; reject: (error: unknown) => void }

const isUnanswered = (error: unknown) => isNetworkError(error) || isRequestTimeoutError(error)

/** A resend also survives an expired session and a struggling server. */
function isWorthResending(error: unknown): boolean {
  const status = normalizeApiError(error)?.status
  return isUnanswered(error) || status === 401 || status === 408 || status === 429 || (status != null && status >= 500)
}

function toRequest(item: QueuedCountEntry, now: number): CountEntryRequest {
  const late = item.attempted || now - Date.parse(item.capturedAt) > LATE_AFTER_MS
  const countedAt = item.sessionCountedAt ?? (late ? item.capturedAt : undefined)
  return {
    lineId: item.lineId,
    quantity: item.quantity,
    clientEntryId: item.id,
    ...(countedAt ? { countedAt } : {}),
    // The server refuses a late entry that a newer count has overtaken.
    ...(late ? { queued: true } : {}),
  }
}

function readStored(storageKey: string): QueuedCountEntry[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]')
    return Array.isArray(parsed) ? (parsed as QueuedCountEntry[]) : []
  } catch {
    return []
  }
}

export function createCountEntryQueue(storageKey: string, errorText: (error: unknown) => string) {
  let state: CountEntryQueueState = { items: readStored(storageKey), unreachable: false, persisted: true }
  let running: Promise<void> | null = null
  let busy = false
  /** The network came back during a run: that run may still fail on the old connection, so another one follows it. */
  let resendAfterRun: CountEntrySend | null = null
  const listeners = new Set<() => void>()
  const waiters = new Map<string, Waiter>()

  const emit = (next: Partial<CountEntryQueueState>) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  /** Reads storage before writing, so a second tab's entries are not overwritten. */
  const change = (update: (items: readonly QueuedCountEntry[]) => readonly QueuedCountEntry[]) => {
    const items = update(state.persisted ? readStored(storageKey) : state.items)
    let persisted = true
    try {
      if (items.length === 0) window.localStorage.removeItem(storageKey)
      else window.localStorage.setItem(storageKey, JSON.stringify(items))
    } catch {
      persisted = false
    }
    emit({ items, persisted })
  }

  const remove = (id: string) => change((items) => items.filter((item) => item.id !== id))
  const patch = (id: string, values: Partial<QueuedCountEntry>) =>
    change((items) => items.map((item) => (item.id === id ? { ...item, ...values } : item)))

  const settle = (id: string, run: (waiter: Waiter) => void) => {
    const waiter = waiters.get(id)
    waiters.delete(id)
    if (waiter) run(waiter)
  }

  /** True when the next entry may be sent; false when the server cannot be reached for now. */
  const sendOne = async (item: QueuedCountEntry, send: CountEntrySend): Promise<boolean> => {
    const firstAttempt = waiters.has(item.id) && !item.attempted
    try {
      await send(toRequest(item, Date.now()))
    } catch (error: unknown) {
      if (firstAttempt ? isUnanswered(error) : isWorthResending(error)) {
        // Everything behind it waits as well, so it is all sent later with its own count time.
        change((items) => items.map((waiting) => ({ ...waiting, attempted: true })))
        emit({ unreachable: isUnanswered(error) })
        return false
      }
      // Refused while the counter is still looking at the field: hand the quantity back instead of keeping it.
      if (firstAttempt) remove(item.id)
      else patch(item.id, { error: errorText(error) })
      emit({ unreachable: false })
      settle(item.id, (waiter) => waiter.reject(error))
      return true
    }
    remove(item.id)
    emit({ unreachable: false })
    settle(item.id, (waiter) => waiter.resolve('saved'))
    return true
  }

  const drain = async (send: CountEntrySend) => {
    try {
      for (;;) {
        const next = (state.persisted ? readStored(storageKey) : state.items).find((item) => !item.error)
        if (!next || !(await sendOne(next, send))) return
      }
    } finally {
      // Free first, then answer: whoever continues on "queued" can start the next run at once.
      busy = false
      for (const id of [...waiters.keys()]) settle(id, (waiter) => waiter.resolve('queued'))
      const resend = resendAfterRun
      resendAfterRun = null
      if (resend) void flush(resend)
    }
  }

  /** Sends the waiting entries oldest first; one run at a time. */
  const flush = (send: CountEntrySend): Promise<void> => {
    if (!busy) {
      busy = true
      running = drain(send)
    }
    return running ?? Promise.resolve()
  }

  /** The network is back: send now, or right after the send that is still running. */
  const reconnected = (send: CountEntrySend) => {
    if (busy) resendAfterRun = send
    else void flush(send)
  }

  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    flush,
    reconnected,
    discard: remove,
    submit: (draft: CountEntryDraft, send: CountEntrySend): Promise<SubmitOutcome> => {
      const item: QueuedCountEntry = { ...draft, id: crypto.randomUUID(), capturedAt: new Date().toISOString() }
      change((items) => [...items, item])
      const outcome = new Promise<SubmitOutcome>((resolve, reject) => waiters.set(item.id, { resolve, reject }))
      void flush(send)
      return outcome
    },
  }
}

export type CountEntryQueue = ReturnType<typeof createCountEntryQueue>
