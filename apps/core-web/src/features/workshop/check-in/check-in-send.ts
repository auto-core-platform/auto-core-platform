import { fetchWorkshopCheckInRecord, type UpdateWorkshopCheckInPayload, type WorkshopCheckIn } from '@/api/workshop-check-in'
import { buildUpdatePayload, draftFromCheckIn, snapshotsEqual, type CheckInDraftSnapshot } from './check-in-draft'
import { resolveWorkshopCheckInErrorCode } from './check-in-errors'

/** Draft saves and photo uploads both move the revision, so they are sent one at a time (AUT-3901). */
export type CheckInSendTurn = {
  run: <T>(task: () => Promise<T>) => Promise<T>
  noteRevision: (revision: number) => void
  revision: (known: number) => number
}

export function createCheckInSendTurn(): CheckInSendTurn {
  let tail: Promise<unknown> = Promise.resolve()
  let latest = 0
  return {
    run: (task) => {
      const result = tail.then(task)
      tail = result.catch(() => undefined)
      return result
    },
    noteRevision: (revision) => {
      latest = Math.max(latest, revision)
    },
    revision: (known) => Math.max(known, latest),
  }
}

/** The request got no answer: no network, or the connection dropped on the way. */
function isNetworkError(error: unknown): boolean {
  if (!navigator.onLine) return true
  return error instanceof TypeError || (error as { name?: string } | null)?.name === 'TimeoutError'
}

type SendDraftInput = {
  orderId: string
  snapshot: CheckInDraftSnapshot
  signal: AbortSignal
  turn: CheckInSendTurn
  knownRevision: () => number
  /** Sent without an answer: the server may or may not hold it. */
  unconfirmedRef: { current: CheckInDraftSnapshot | null }
  send: (input: { orderId: string; body: UpdateWorkshopCheckInPayload }) => Promise<WorkshopCheckIn>
}

/** A conflict with our own unanswered save is not a conflict: take its revision and send again. */
async function sendOverOwnSave(input: SendDraftInput): Promise<WorkshopCheckIn> {
  const { orderId, snapshot, turn, send, unconfirmedRef } = input
  const sendAt = (revision: number) => send({ orderId, body: buildUpdatePayload(revision, snapshot) })
  try {
    return await sendAt(turn.revision(input.knownRevision()))
  } catch (error: unknown) {
    const unconfirmed = unconfirmedRef.current
    if (!unconfirmed || resolveWorkshopCheckInErrorCode(error) !== 'CHECK_IN_CONFLICT') throw error
    const fresh = await fetchWorkshopCheckInRecord(orderId)
    if (!fresh || !snapshotsEqual(draftFromCheckIn(fresh), unconfirmed)) throw error
    return sendAt(fresh.revision)
  }
}

/**
 * Sends the draft when its turn comes. `unsent` means there is no network and the draft stays on the
 * device; `superseded` means a newer draft replaced it while waiting.
 */
export async function sendCheckInDraft(
  input: SendDraftInput,
): Promise<WorkshopCheckIn | 'unsent' | 'superseded'> {
  // Offline never waits for a running request.
  if (!navigator.onLine) return 'unsent'
  return input.turn.run(async () => {
    if (input.signal.aborted) return 'superseded'
    try {
      const result = await sendOverOwnSave(input)
      input.turn.noteRevision(result.revision)
      input.unconfirmedRef.current = null
      return result
    } catch (error: unknown) {
      if (!isNetworkError(error)) throw error
      input.unconfirmedRef.current = input.snapshot
      return 'unsent'
    }
  })
}
