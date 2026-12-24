import { draftFromCheckIn, reconcileDraft, type CheckInDraftSnapshot } from './check-in-draft'
import type { UnansweredDraft } from './check-in-send'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'

/**
 * What this device knows about the server while a draft is open.
 *
 * `revision`, `saved` and `stored` describe one record: the one the draft is based on. They only move together
 * (`acknowledgeSave`, `rebaseDraft`, `takeRecord`). A draft sent on the revision of a record it does not contain
 * overwrites the change of a colleague without a conflict.
 */
export type CheckInDraftSync = {
  revision: number
  /** The draft fields of that record as this device sent or read them. */
  saved: CheckInDraftSnapshot | null
  /** The same fields as the server stored them: it drops double warning lights, for example. */
  stored: CheckInDraftSnapshot | null
  /** Set while the server lacks the draft: the revision it was typed on. A refetch does not move it. */
  unsent: { baseRevision: number } | null
  /** The save on its way, so that its own result is not taken for a change by someone else. */
  inFlight: UnansweredDraft | null
  unanswered: { current: UnansweredDraft[] }
  /** The draft the server refused for good. It is not sent again until it changes. */
  refused: CheckInDraftSnapshot | null
  /** The refused draft whose error the user has seen. */
  refusalShown: CheckInDraftSnapshot | null
  /** The newer revision whose conflict was already reported. */
  reportedRevision: number | null
  /** Counts how often server values went into the draft: a save started before that must not be repeated. */
  merges: number
  /** The next record replaces the draft. */
  hydrateFromServer: boolean
}

export function createDraftSync(): CheckInDraftSync {
  return {
    revision: 1,
    saved: null,
    stored: null,
    unsent: null,
    inFlight: null,
    unanswered: { current: [] },
    refused: null,
    refusalShown: null,
    reportedRevision: null,
    merges: 0,
    hydrateFromServer: false,
  }
}

/** The server took `sent` and answered with `result`. */
export function acknowledgeSave(sync: CheckInDraftSync, sent: CheckInDraftSnapshot, result: WorkshopCheckIn) {
  // A newer record may have arrived while this save was on its way.
  if (result.revision < sync.revision) return
  sync.revision = result.revision
  sync.saved = sent
  sync.stored = draftFromCheckIn(result)
}

/** The draft becomes the content of this record. */
export function takeRecord(sync: CheckInDraftSync, content: CheckInDraftSnapshot, revision: number) {
  sync.revision = revision
  sync.saved = content
  sync.stored = content
  sync.reportedRevision = null
  sync.hydrateFromServer = false
  sync.merges += 1
}

/**
 * Puts the open draft on top of a newer record. Fields only the server changed are taken over. When both sides
 * changed a field, nothing moves: the draft stays on its old revision, so the server refuses it.
 */
export function rebaseDraft(sync: CheckInDraftSync, draft: CheckInDraftSnapshot, server: CheckInDraftSnapshot, revision: number) {
  const base = [sync.saved, sync.stored].filter((content) => content !== null)
  // A send from an older revision than the base has long been decided.
  const own = [sync.inFlight, ...sync.unanswered.current]
    .filter((sent) => sent !== null)
    .filter((sent) => sent.revision >= sync.revision)
    .map((sent) => sent.snapshot)
  const result = reconcileDraft({ server, base, own, draft })
  if (result.conflict) return result
  sync.revision = revision
  sync.stored = server
  sync.reportedRevision = null
  if (result.serverChanged) sync.saved = server
  if (result.taken) sync.merges += 1
  return result
}
