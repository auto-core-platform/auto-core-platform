import { isNetworkError, isRequestTimeoutError } from '@/api/request-timeout'
import { fetchWorkshopCheckInRecord, type UpdateWorkshopCheckInPayload, type WorkshopCheckIn } from '@/api/workshop-check-in'
import { buildUpdatePayload, draftFromCheckIn, snapshotsEqual, type CheckInDraftSnapshot } from './check-in-draft'
import { resolveWorkshopCheckInErrorCode } from './check-in-errors'

/**
 * Draft saves, checklist answers and photo uploads all move the revision, so they are sent one at a time
 * (AUT-3901).
 */
export type CheckInSendTurn = {
  run: <T>(task: () => Promise<T>) => Promise<T>
  /** The server applied our own send from `sentFrom`, which moved the revision one up. */
  noteRevision: (sentFrom: number) => void
  /** `known` moved up across our own sends only: a foreign change in between stays visible as a conflict. */
  revision: (known: number) => number
}

export function createCheckInSendTurn(): CheckInSendTurn {
  let tail: Promise<unknown> = Promise.resolve()
  const ownSends = new Set<number>()
  return {
    run: (task) => {
      const result = tail.then(task)
      tail = result.catch(() => undefined)
      return result
    },
    noteRevision: (sentFrom) => {
      ownSends.add(sentFrom)
    },
    revision: (known) => {
      let revision = known
      while (ownSends.has(revision)) revision += 1
      return revision
    },
  }
}

/** The request got no answer: no network, or the connection dropped on the way. */
export function isUnanswered(error: unknown): boolean {
  return !navigator.onLine || isNetworkError(error) || isRequestTimeoutError(error)
}

type SendDraftInput = {
  orderId: string
  snapshot: CheckInDraftSnapshot
  signal: AbortSignal
  turn: CheckInSendTurn
  knownRevision: () => number
  /** The draft fields as this device last knew them on the server. */
  baseline: () => CheckInDraftSnapshot | null
  /** Every draft sent without an answer since the last confirmed one: the server may hold any of them. */
  unansweredRef: { current: CheckInDraftSnapshot[] }
  send: (input: { orderId: string; body: UpdateWorkshopCheckInPayload }) => Promise<WorkshopCheckIn>
}

async function sendAt(input: SendDraftInput, revision: number): Promise<WorkshopCheckIn> {
  const { orderId, snapshot, turn } = input
  try {
    const result = await input.send({ orderId, body: buildUpdatePayload(revision, snapshot) })
    turn.noteRevision(revision)
    return result
  } catch (error: unknown) {
    if (isUnanswered(error)) input.unansweredRef.current.push(snapshot)
    throw error
  }
}

/**
 * A 409 is a real conflict only when someone else changed the draft fields. If the server still holds what this
 * device last knew, or a save of ours that got no answer, only the revision moved (our photo or checklist
 * answer, AUT-3901): send again on top of it.
 */
async function sendOverOwnChanges(input: SendDraftInput): Promise<WorkshopCheckIn> {
  try {
    return await sendAt(input, input.turn.revision(input.knownRevision()))
  } catch (error: unknown) {
    if (resolveWorkshopCheckInErrorCode(error) !== 'CHECK_IN_CONFLICT') throw error
    const fresh = await fetchWorkshopCheckInRecord(input.orderId)
    if (!fresh) throw error
    const server = draftFromCheckIn(fresh)
    const baseline = input.baseline()
    const known = baseline ? [baseline, ...input.unansweredRef.current] : input.unansweredRef.current
    if (!known.some((draft) => snapshotsEqual(server, draft))) throw error
    return sendAt(input, fresh.revision)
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
      const result = await sendOverOwnChanges(input)
      input.unansweredRef.current = []
      return result
    } catch (error: unknown) {
      if (!isUnanswered(error)) throw error
      return 'unsent'
    }
  })
}
