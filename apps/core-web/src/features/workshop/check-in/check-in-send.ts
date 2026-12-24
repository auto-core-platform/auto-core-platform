import { isNetworkError, isRequestTimeoutError } from '@/api/request-timeout'
import { fetchWorkshopCheckInRecord, type UpdateWorkshopCheckInPayload, type WorkshopCheckIn } from '@/api/workshop-check-in'
import {
  buildUpdatePayload,
  draftFromCheckIn,
  snapshotsEqual,
  withoutMedia,
  type CheckInDraftSnapshot,
} from './check-in-draft'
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

/** A draft sent without an answer, and the revision it was sent from. */
export type UnansweredDraft = { snapshot: CheckInDraftSnapshot; revision: number }

type SendDraftInput = {
  orderId: string
  snapshot: CheckInDraftSnapshot
  signal: AbortSignal
  turn: CheckInSendTurn
  knownRevision: () => number
  /** The draft fields as this device last knew them on the server. */
  baseline: () => CheckInDraftSnapshot | null
  /** Server values went into the draft since this save started: repeating it would overwrite them. */
  outdated?: () => boolean
  /** Every draft sent without an answer since the last confirmed one: the server may hold any of them. */
  unansweredRef: { current: UnansweredDraft[] }
  /** Photos still in the upload queue: the API refuses a marker that names one. */
  pendingMediaIds?: () => Promise<string[]>
  /** Told what is sent, which lacks links to queued photos. */
  onOutgoing?: (sent: CheckInDraftSnapshot) => void
  send: (input: { orderId: string; body: UpdateWorkshopCheckInPayload }) => Promise<WorkshopCheckIn>
}

async function sendAt(input: SendDraftInput, revision: number): Promise<WorkshopCheckIn> {
  const { orderId, snapshot, turn } = input
  try {
    const result = await input.send({ orderId, body: buildUpdatePayload(revision, snapshot) })
    turn.noteRevision(revision)
    return result
  } catch (error: unknown) {
    if (isUnanswered(error)) input.unansweredRef.current.push({ snapshot, revision })
    throw error
  }
}

/**
 * A 409 is a real conflict only when someone else changed the draft fields. If the server still holds what this
 * device last knew, or a save of ours that got no answer, only the revision moved (our save, photo or checklist
 * answer, AUT-3901): send again on top of it.
 */
async function sendOverOwnChanges(input: SendDraftInput): Promise<WorkshopCheckIn | 'superseded'> {
  try {
    return await sendAt(input, input.turn.revision(input.knownRevision()))
  } catch (error: unknown) {
    if (resolveWorkshopCheckInErrorCode(error) !== 'CHECK_IN_CONFLICT') throw error
    const fresh = await fetchWorkshopCheckInRecord(input.orderId)
    if (input.outdated?.()) return 'superseded'
    if (!fresh) throw error
    const server = draftFromCheckIn(fresh)
    const baseline = input.baseline()
    if (!baseline || !snapshotsEqual(server, baseline)) {
      const own = input.unansweredRef.current.find((sent) => snapshotsEqual(server, sent.snapshot))
      if (!own) throw error
      input.turn.noteRevision(own.revision)
    }
    return sendAt(input, fresh.revision)
  }
}

/**
 * Sends the draft when its turn comes. `unsent` means the server cannot take it yet (no network, or only links
 * to queued photos are new) and it stays on the device; `superseded` means a newer draft replaced it.
 */
export async function sendCheckInDraft(
  input: SendDraftInput,
): Promise<WorkshopCheckIn | 'unsent' | 'superseded'> {
  // Offline never waits for a running request.
  if (!navigator.onLine) return 'unsent'
  return input.turn.run(async () => {
    if (input.signal.aborted) return 'superseded'
    const snapshot = withoutMedia(input.snapshot, (await input.pendingMediaIds?.()) ?? [])
    input.onOutgoing?.(snapshot)
    const baseline = input.baseline()
    if (input.outdated?.()) return 'superseded'
    if (snapshot !== input.snapshot && baseline && snapshotsEqual(baseline, snapshot)) return 'unsent'
    try {
      const result = await sendOverOwnChanges({ ...input, snapshot })
      if (result !== 'superseded') input.unansweredRef.current = []
      return result
    } catch (error: unknown) {
      if (!isUnanswered(error)) throw error
      return input.outdated?.() ? 'superseded' : 'unsent'
    }
  })
}
